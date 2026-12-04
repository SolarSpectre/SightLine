import { SpotifyError } from "../../domain";
import {
  buildAuthorizeUrl,
  createPkcePair,
  formEncode,
  parseAuthCallback,
  type AuthBrowser,
  type PkceCrypto,
} from "./pkce";
import type { FetchLike } from "./spotify-http";
import { isInvalidGrant, parseTokenGrant } from "./spotify-wire";
import type { SpotifyTokens, TokenStore } from "./token-store";

export type SpotifyAuth = {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  isAuthorized(): Promise<boolean>;
  accessToken(): Promise<string>;
  refreshAfterRejection(rejectedAccessToken: string): Promise<string>;
  /** True while connect / disconnect / refresh holds the auth mutex. */
  isBusy(): boolean;
  /** Monotonic epoch; bumps on connect-start/complete, cancel, disconnect. */
  authSession(): number;
};

export const SPOTIFY_TOKEN_URL = "https://accounts.spotify.com/api/token";
export const REFRESH_SKEW_MS = 60_000;
export const DEFAULT_TOKEN_FETCH_TIMEOUT_MS = 15_000;

/**
 * Strictly serialized auth.
 *
 * One async mutex runs connect, disconnect, refresh, and token saves.
 * At most one connect is in flight (a second call joins the first).
 * Refresh is single-flight per refresh-token value — never a second POST
 * for the same single-use Spotify refresh token. Epoch only guards results
 * of network calls that already started before a session change.
 */
export function createSpotifyAuth(deps: {
  clientId: string;
  redirectUri: string;
  tokenStore: TokenStore;
  authBrowser: AuthBrowser;
  pkceCrypto: PkceCrypto;
  fetch: FetchLike;
  now: () => number;
  tokenFetchTimeoutMs?: number;
}): SpotifyAuth {
  let epoch = 0;
  let busy = false;
  let opChain: Promise<unknown> = Promise.resolve();
  let connectInFlight: Promise<void> | null = null;
  /** Dedupe refresh POSTs by the refresh-token value Spotify consumes. */
  const refreshByToken = new Map<string, Promise<string>>();

  function runExclusive<T>(op: () => Promise<T>): Promise<T> {
    const run = opChain.then(
      async () => {
        busy = true;
        try {
          return await op();
        } finally {
          busy = false;
        }
      },
      async () => {
        busy = true;
        try {
          return await op();
        } finally {
          busy = false;
        }
      },
    );
    opChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  function connect(): Promise<void> {
    if (connectInFlight) {
      return connectInFlight;
    }
    connectInFlight = runExclusive(runConnect).finally(() => {
      connectInFlight = null;
    });
    return connectInFlight;
  }

  async function runConnect(): Promise<void> {
    epoch += 1; // connect-start
    const connectEpoch = epoch;

    const pkce = await createPkcePair(deps.pkceCrypto);
    if (connectEpoch !== epoch) {
      throw new SpotifyError({ kind: "not_authorized" });
    }
    const authUrl = buildAuthorizeUrl({
      clientId: deps.clientId,
      redirectUri: deps.redirectUri,
      codeChallenge: pkce.codeChallenge,
      state: pkce.state,
    });
    const result = await deps.authBrowser.openAuthSession(
      authUrl,
      deps.redirectUri,
    );
    if (connectEpoch !== epoch) {
      throw new SpotifyError({ kind: "not_authorized" });
    }
    if (result.kind === "cancelled") {
      epoch += 1; // cancel
      throw new SpotifyError({ kind: "auth_cancelled" });
    }
    const callback = parseAuthCallback(result.url, pkce.state);
    if (callback.kind !== "code") {
      epoch += 1;
      throw new SpotifyError({
        kind: callback.kind === "cancelled" ? "auth_cancelled" : "auth_failed",
      });
    }

    const response = await postToken({
      grant_type: "authorization_code",
      code: callback.code,
      redirect_uri: deps.redirectUri,
      client_id: deps.clientId,
      code_verifier: pkce.codeVerifier,
    });
    // Epoch guards the already-started exchange.
    if (connectEpoch !== epoch) {
      throw new SpotifyError({ kind: "not_authorized" });
    }
    if (response.status !== 200) {
      epoch += 1;
      throw new SpotifyError({ kind: "auth_failed" });
    }
    const tokens = parseTokenGrant(await readJson(response), deps.now());
    await deps.tokenStore.save(tokens);
    if (connectEpoch !== epoch) {
      // Disconnect won while we saved — undo only our blob.
      const after = await deps.tokenStore.load();
      if (
        after?.accessToken === tokens.accessToken &&
        after.refreshToken === tokens.refreshToken
      ) {
        await deps.tokenStore.clear();
      }
      throw new SpotifyError({ kind: "not_authorized" });
    }
    epoch += 1; // connect-complete
  }

  function disconnect(): Promise<void> {
    return runExclusive(async () => {
      epoch += 1;
      // Await any refresh that joined before we acquired the mutex.
      await settleTrackedRefreshes();
      await deps.tokenStore.clear();
    });
  }

  function accessToken(): Promise<string> {
    return runExclusive(async () => {
      const tokens = await deps.tokenStore.load();
      if (!tokens) {
        throw new SpotifyError({ kind: "not_authorized" });
      }
      if (deps.now() < tokens.expiresAtMs - REFRESH_SKEW_MS) {
        return tokens.accessToken;
      }
      return refreshFor(tokens);
    });
  }

  function refreshAfterRejection(rejected: string): Promise<string> {
    return runExclusive(async () => {
      const tokens = await deps.tokenStore.load();
      if (!tokens) {
        throw new SpotifyError({ kind: "not_authorized" });
      }
      if (tokens.accessToken !== rejected) {
        return tokens.accessToken;
      }
      return refreshFor(tokens);
    });
  }

  /**
   * Single-flight by refresh-token value. Callers already hold the mutex, so
   * a second caller for the same token joins the same promise after the first
   * releases — or, if still mapped, awaits without a second POST.
   */
  function refreshFor(current: SpotifyTokens): Promise<string> {
    const key = current.refreshToken;
    const existing = refreshByToken.get(key);
    if (existing) {
      return existing;
    }
    const promise = runRefresh(current).finally(() => {
      if (refreshByToken.get(key) === promise) {
        refreshByToken.delete(key);
      }
    });
    refreshByToken.set(key, promise);
    return promise;
  }

  async function runRefresh(current: SpotifyTokens): Promise<string> {
    const startedEpoch = epoch;
    const response = await postToken({
      grant_type: "refresh_token",
      refresh_token: current.refreshToken,
      client_id: deps.clientId,
    });
    if (response.status === 200) {
      const tokens = parseTokenGrant(
        await readJson(response),
        deps.now(),
        current.refreshToken,
      );
      // Epoch / identity guard for the already-started refresh POST.
      const latest = await deps.tokenStore.load();
      if (!latest || latest.refreshToken !== current.refreshToken) {
        throw new SpotifyError({ kind: "not_authorized" });
      }
      if (startedEpoch !== epoch && latest.refreshToken !== current.refreshToken) {
        throw new SpotifyError({ kind: "not_authorized" });
      }
      await deps.tokenStore.save(tokens);
      const still = await deps.tokenStore.load();
      if (!still || still.accessToken !== tokens.accessToken) {
        throw new SpotifyError({ kind: "not_authorized" });
      }
      return tokens.accessToken;
    }
    if (response.status >= 500) {
      throw new SpotifyError({ kind: "unavailable" });
    }
    if (isInvalidGrant(await response.json().catch(() => null))) {
      const latest = await deps.tokenStore.load();
      if (latest && latest.refreshToken === current.refreshToken) {
        await deps.tokenStore.clear();
      }
      throw new SpotifyError({ kind: "not_authorized" });
    }
    throw new SpotifyError({ kind: "auth_failed" });
  }

  async function settleTrackedRefreshes(): Promise<void> {
    const pending = [...refreshByToken.values()];
    if (pending.length === 0) {
      return;
    }
    await Promise.all(pending.map((p) => p.catch(() => undefined)));
  }

  async function postToken(params: Record<string, string>) {
    const timeoutMs =
      deps.tokenFetchTimeoutMs ?? DEFAULT_TOKEN_FETCH_TIMEOUT_MS;
    const controller = new AbortController();
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function attempt(): Promise<TokenPost> {
      try {
        const response = await deps.fetch(SPOTIFY_TOKEN_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: formEncode(params),
          signal: controller.signal,
        });
        return { kind: "response", response };
      } catch (cause) {
        return { kind: "error", cause };
      }
    }

    try {
      const fetchResult = attempt();
      const timeoutResult = new Promise<TokenPost>((resolve) => {
        timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
          resolve({ kind: "timeout" });
        }, timeoutMs);
      });
      const winner = await Promise.race([fetchResult, timeoutResult]);
      if (winner.kind === "response") {
        return winner.response;
      }
      if (winner.kind === "timeout") {
        throw new SpotifyError({ kind: "timeout" });
      }
      if (timedOut || isAbortError(winner.cause)) {
        throw new SpotifyError({ kind: "timeout" }, { cause: winner.cause });
      }
      throw new SpotifyError({ kind: "network" }, { cause: winner.cause });
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }

  return {
    connect,
    disconnect,
    isAuthorized: async () => (await deps.tokenStore.load()) !== null,
    accessToken,
    refreshAfterRejection,
    isBusy: () => busy || connectInFlight !== null || refreshByToken.size > 0,
    authSession: () => epoch,
  };
}

type TokenPost =
  | { kind: "response"; response: Awaited<ReturnType<FetchLike>> }
  | { kind: "error"; cause: unknown }
  | { kind: "timeout" };

function isAbortError(cause: unknown): boolean {
  return (
    typeof cause === "object" &&
    cause !== null &&
    "name" in cause &&
    (cause.name === "AbortError" || cause.name === "TimeoutError")
  );
}

async function readJson(response: {
  json(): Promise<unknown>;
}): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new SpotifyError({ kind: "bad_response" });
  }
}
