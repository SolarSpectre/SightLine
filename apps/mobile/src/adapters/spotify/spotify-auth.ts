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
  /** Monotonic session id; bumps on connect start/save and disconnect. */
  authSession(): number;
};

export const SPOTIFY_TOKEN_URL = "https://accounts.spotify.com/api/token";
export const REFRESH_SKEW_MS = 60_000;

/** The only writer of the TokenStore. */
export function createSpotifyAuth(deps: {
  clientId: string;
  redirectUri: string;
  tokenStore: TokenStore;
  authBrowser: AuthBrowser;
  pkceCrypto: PkceCrypto;
  fetch: FetchLike;
  now: () => number;
}): SpotifyAuth {
  let inFlightRefresh: Promise<string> | null = null;
  /**
   * Bumped on connect start, successful connect save, and disconnect.
   * Every refresh save/clear/gate release checks this generation.
   */
  let authGeneration = 0;

  async function connect(): Promise<void> {
    // Invalidate refreshes that started before consent opens, and drop any
    // stale single-flight gate so B cannot inherit A's pending promise.
    authGeneration += 1;
    inFlightRefresh = null;
    const generation = authGeneration;

    const pkce = await createPkcePair(deps.pkceCrypto);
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
    if (result.kind === "cancelled") {
      throw new SpotifyError({ kind: "auth_cancelled" });
    }
    const callback = parseAuthCallback(result.url, pkce.state);
    if (callback.kind !== "code") {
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
    if (response.status !== 200) {
      throw new SpotifyError({ kind: "auth_failed" });
    }
    const tokens = parseTokenGrant(await readJson(response), deps.now());
    if (generation !== authGeneration) {
      throw new SpotifyError({ kind: "not_authorized" });
    }
    await deps.tokenStore.save(tokens);
    // Invalidate refreshes that started during the open consent window
    // (they share `generation` until this second bump).
    authGeneration += 1;
  }

  async function disconnect(): Promise<void> {
    authGeneration += 1;
    // Drop the gate so a later connect cannot reuse a stale in-flight promise
    // via `??=`. The stale refresh's finally only clears if it still owns the slot.
    inFlightRefresh = null;
    await deps.tokenStore.clear();
  }

  async function accessToken(): Promise<string> {
    const tokens = await loadOrReject();
    if (deps.now() < tokens.expiresAtMs - REFRESH_SKEW_MS) {
      return tokens.accessToken;
    }
    return refresh();
  }

  async function refreshAfterRejection(rejected: string): Promise<string> {
    const tokens = await loadOrReject();
    if (tokens.accessToken !== rejected) {
      return tokens.accessToken;
    }
    return refresh();
  }

  /** Spotify may rotate the refresh token, so concurrent callers share one refresh. */
  function refresh(): Promise<string> {
    inFlightRefresh ??= beginRefresh();
    return inFlightRefresh;
  }

  function beginRefresh(): Promise<string> {
    const generation = authGeneration;
    const promise = runRefresh(generation).finally(() => {
      // Only the owner of the current gate may release it.
      if (inFlightRefresh === promise) {
        inFlightRefresh = null;
      }
    });
    return promise;
  }

  async function runRefresh(generation: number): Promise<string> {
    const current = await loadOrReject();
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
      await commitRefreshWrite(
        generation,
        current,
        () => deps.tokenStore.save(tokens),
        tokens,
      );
      return tokens.accessToken;
    }
    if (response.status >= 500) {
      throw new SpotifyError({ kind: "unavailable" });
    }
    if (isInvalidGrant(await response.json().catch(() => null))) {
      await commitRefreshWrite(generation, current, () =>
        deps.tokenStore.clear(),
      );
      throw new SpotifyError({ kind: "not_authorized" });
    }
    throw new SpotifyError({ kind: "auth_failed" });
  }

  /**
   * Save or clear only if this refresh still owns the auth generation and the
   * store still holds the refresh token we started with (Account B safe).
   * Re-checks after the await so an async TokenStore.save cannot resurrect
   * tokens after Disconnect (SecureStore TOCTOU).
   */
  async function commitRefreshWrite(
    generation: number,
    startedWith: SpotifyTokens,
    write: () => Promise<void>,
    written?: SpotifyTokens,
  ): Promise<void> {
    if (generation !== authGeneration) {
      throw new SpotifyError({ kind: "not_authorized" });
    }
    const latest = await deps.tokenStore.load();
    if (!latest || latest.refreshToken !== startedWith.refreshToken) {
      throw new SpotifyError({ kind: "not_authorized" });
    }
    if (generation !== authGeneration) {
      throw new SpotifyError({ kind: "not_authorized" });
    }
    await write();
    if (generation !== authGeneration) {
      if (written) {
        const after = await deps.tokenStore.load();
        // Undo only our resurrected write — never clear a newer account.
        if (
          after?.accessToken === written.accessToken &&
          after.refreshToken === written.refreshToken
        ) {
          await deps.tokenStore.clear();
        }
      }
      throw new SpotifyError({ kind: "not_authorized" });
    }
  }

  async function loadOrReject(): Promise<SpotifyTokens> {
    const tokens = await deps.tokenStore.load();
    if (!tokens) {
      throw new SpotifyError({ kind: "not_authorized" });
    }
    return tokens;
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
    authSession: () => authGeneration,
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
