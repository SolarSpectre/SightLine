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
  /** Bumped on connect/disconnect so a stale refresh cannot save or clear. */
  let authGeneration = 0;

  async function connect(): Promise<void> {
    // Invalidate any in-flight refresh before exchanging a new code.
    authGeneration += 1;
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
  }

  async function disconnect(): Promise<void> {
    authGeneration += 1;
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
    inFlightRefresh ??= runRefresh().finally(() => {
      inFlightRefresh = null;
    });
    return inFlightRefresh;
  }

  async function runRefresh(): Promise<string> {
    const generation = authGeneration;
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
      if (generation !== authGeneration) {
        throw new SpotifyError({ kind: "not_authorized" });
      }
      await deps.tokenStore.save(tokens);
      return tokens.accessToken;
    }
    if (response.status >= 500) {
      throw new SpotifyError({ kind: "unavailable" });
    }
    if (isInvalidGrant(await response.json().catch(() => null))) {
      if (generation !== authGeneration) {
        // Another connect/disconnect won; do not wipe their tokens.
        throw new SpotifyError({ kind: "not_authorized" });
      }
      await deps.tokenStore.clear();
      throw new SpotifyError({ kind: "not_authorized" });
    }
    throw new SpotifyError({ kind: "auth_failed" });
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
