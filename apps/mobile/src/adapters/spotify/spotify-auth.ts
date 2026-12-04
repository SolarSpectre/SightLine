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
    try {
      return await deps.fetch(SPOTIFY_TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: formEncode(params),
      });
    } catch (cause) {
      throw new SpotifyError({ kind: "network" }, { cause });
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

async function readJson(response: {
  json(): Promise<unknown>;
}): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new SpotifyError({ kind: "bad_response" });
  }
}
