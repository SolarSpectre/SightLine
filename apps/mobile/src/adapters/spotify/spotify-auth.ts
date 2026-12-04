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
  /** Monotonic epoch; bumps on connect-start/complete, cancel, disconnect. */
  authSession(): number;
};

export const SPOTIFY_TOKEN_URL = "https://accounts.spotify.com/api/token";
export const REFRESH_SKEW_MS = 60_000;

type RefreshSlot = {
  epoch: number;
  promise: Promise<string>;
};

/**
 * Serialized auth state machine.
 *
 * - One epoch counter: connect-start, connect-complete, cancel, disconnect.
 * - Every store mutation runs on one FIFO queue with compare-and-set checks.
 * - `inFlightRefresh` is keyed by epoch so Account B never awaits A's promise.
 * - Refresh that starts while consent is open waits for the consent barrier.
 * - A refresh grant may land after cancel if the store still holds that account
 *   (keeps A authorized when Connect is cancelled mid-rotation).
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
  let refreshSlot: RefreshSlot | null = null;
  /** Resolves when an open consent window ends (complete or cancel). */
  let consentBarrier: Promise<void> | null = null;
  let releaseConsent: (() => void) | null = null;
  /** Serializes every TokenStore load/save/clear through this auth instance. */
  let storeChain: Promise<unknown> = Promise.resolve();

  function bumpEpoch(): number {
    epoch += 1;
    // Drop the slot so a later refresh cannot join an older-epoch promise.
    refreshSlot = null;
    return epoch;
  }

  function enqueueStore<T>(op: () => Promise<T>): Promise<T> {
    const run = storeChain.then(op, op);
    storeChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function connect(): Promise<void> {
    bumpEpoch(); // connect-start
    const connectEpoch = epoch;
    consentBarrier = new Promise<void>((resolve) => {
      releaseConsent = resolve;
    });

    try {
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
        bumpEpoch(); // cancel
        throw new SpotifyError({ kind: "auth_cancelled" });
      }
      const callback = parseAuthCallback(result.url, pkce.state);
      if (callback.kind !== "code") {
        bumpEpoch(); // cancel-equivalent failure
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
      if (connectEpoch !== epoch) {
        throw new SpotifyError({ kind: "not_authorized" });
      }
      if (response.status !== 200) {
        bumpEpoch();
        throw new SpotifyError({ kind: "auth_failed" });
      }
      const tokens = parseTokenGrant(await readJson(response), deps.now());
      const saved = await casSaveConnect(connectEpoch, tokens);
      if (!saved) {
        throw new SpotifyError({ kind: "not_authorized" });
      }
      bumpEpoch(); // connect-complete — invalidates mid-consent refresh epochs
    } finally {
      releaseConsent?.();
      releaseConsent = null;
      consentBarrier = null;
    }
  }

  async function disconnect(): Promise<void> {
    const disconnectEpoch = bumpEpoch();
    await casClear(disconnectEpoch);
  }

  async function accessToken(): Promise<string> {
    await waitOutConsent();
    const tokens = await loadOrReject();
    if (deps.now() < tokens.expiresAtMs - REFRESH_SKEW_MS) {
      return tokens.accessToken;
    }
    return refresh();
  }

  async function refreshAfterRejection(rejected: string): Promise<string> {
    await waitOutConsent();
    const tokens = await loadOrReject();
    if (tokens.accessToken !== rejected) {
      return tokens.accessToken;
    }
    return refresh();
  }

  async function waitOutConsent(): Promise<void> {
    const barrier = consentBarrier;
    if (barrier) {
      await barrier;
    }
  }

  /** Single-flight refresh, keyed by the current epoch. */
  function refresh(): Promise<string> {
    if (refreshSlot && refreshSlot.epoch === epoch) {
      return refreshSlot.promise;
    }
    const refreshEpoch = epoch;
    const promise = runRefresh(refreshEpoch).finally(() => {
      if (refreshSlot?.promise === promise) {
        refreshSlot = null;
      }
    });
    refreshSlot = { epoch: refreshEpoch, promise };
    return promise;
  }

  async function runRefresh(refreshEpoch: number): Promise<string> {
    const current = await enqueueStore(() => deps.tokenStore.load());
    if (!current) {
      throw new SpotifyError({ kind: "not_authorized" });
    }
    // Disconnect / account switch while we waited on the queue.
    if (refreshEpoch !== epoch) {
      // Still allow identity-matched save after cancel (N1); do the network
      // refresh only when this epoch still owns the session OR the store still
      // holds the same refresh token (prior account kept on cancel).
      const latest = await enqueueStore(() => deps.tokenStore.load());
      if (!latest || latest.refreshToken !== current.refreshToken) {
        throw new SpotifyError({ kind: "not_authorized" });
      }
      // Epoch moved (cancel) but account is unchanged — continue and CAS-save.
    }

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
      const saved = await casSaveRefresh(current, tokens);
      if (!saved) {
        throw new SpotifyError({ kind: "not_authorized" });
      }
      // Disconnect may have cleared immediately after our save on the queue.
      const still = await enqueueStore(() => deps.tokenStore.load());
      if (!still || still.accessToken !== tokens.accessToken) {
        throw new SpotifyError({ kind: "not_authorized" });
      }
      return tokens.accessToken;
    }
    if (response.status >= 500) {
      throw new SpotifyError({ kind: "unavailable" });
    }
    if (isInvalidGrant(await response.json().catch(() => null))) {
      const cleared = await casClearIfStill(current);
      if (!cleared) {
        // Account already replaced — do not wipe the new one.
        throw new SpotifyError({ kind: "not_authorized" });
      }
      throw new SpotifyError({ kind: "not_authorized" });
    }
    throw new SpotifyError({ kind: "auth_failed" });
  }

  /**
   * Connect save: write only if this connect-start epoch is still current
   * (no disconnect mid-consent). Runs on the serialized store queue.
   */
  function casSaveConnect(
    connectEpoch: number,
    tokens: SpotifyTokens,
  ): Promise<boolean> {
    return enqueueStore(async () => {
      if (connectEpoch !== epoch) {
        return false;
      }
      await deps.tokenStore.save(tokens);
      // Disconnect after our check but before/during save: undo only if we
      // still own the blob and epoch moved to a disconnect/cancel.
      if (connectEpoch !== epoch) {
        const after = await deps.tokenStore.load();
        if (
          after?.accessToken === tokens.accessToken &&
          after.refreshToken === tokens.refreshToken
        ) {
          await deps.tokenStore.clear();
        }
        return false;
      }
      return true;
    });
  }

  /**
   * Refresh save: write when the store still holds the refresh token we
   * started with. Epoch mismatch alone is OK (cancel keeps Account A).
   * Never overwrite a newer account; never clear on conflict.
   */
  function casSaveRefresh(
    startedWith: SpotifyTokens,
    tokens: SpotifyTokens,
  ): Promise<boolean> {
    return enqueueStore(async () => {
      const latest = await deps.tokenStore.load();
      if (!latest || latest.refreshToken !== startedWith.refreshToken) {
        return false;
      }
      await deps.tokenStore.save(tokens);
      // Re-read: a connect save of B may have been ordered after our check.
      const after = await deps.tokenStore.load();
      if (
        after &&
        after.refreshToken === tokens.refreshToken &&
        after.accessToken === tokens.accessToken
      ) {
        return true;
      }
      // We lost a race with a newer account write — leave newer tokens alone.
      return false;
    });
  }

  function casClear(disconnectEpoch: number): Promise<void> {
    return enqueueStore(async () => {
      if (disconnectEpoch !== epoch) {
        return;
      }
      await deps.tokenStore.clear();
    });
  }

  function casClearIfStill(startedWith: SpotifyTokens): Promise<boolean> {
    return enqueueStore(async () => {
      const latest = await deps.tokenStore.load();
      if (!latest || latest.refreshToken !== startedWith.refreshToken) {
        return false;
      }
      await deps.tokenStore.clear();
      return true;
    });
  }

  async function loadOrReject(): Promise<SpotifyTokens> {
    const tokens = await enqueueStore(() => deps.tokenStore.load());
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
    isAuthorized: async () =>
      (await enqueueStore(() => deps.tokenStore.load())) !== null,
    accessToken,
    refreshAfterRejection,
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
