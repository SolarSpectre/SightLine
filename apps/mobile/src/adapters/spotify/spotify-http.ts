import { SpotifyError, type SpotifyFailure } from "../../domain";
import { isQuotaExceeded } from "./spotify-wire";

export type FetchLike = (
  url: string,
  init?: {
    method?: "GET" | "POST";
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}>;

export type AccessTokenSource = {
  accessToken(): Promise<string>;
  refreshAfterRejection(rejectedAccessToken: string): Promise<string>;
  /** Forgets tokens that Spotify still rejects right after a refresh. */
  disconnect(): Promise<void>;
  /**
   * Monotonic session id from SpotifyAuth. Stale GETs after an account switch
   * must not refresh/retry/disconnect under the new account.
   */
  authSession(): number;
};

export type SpotifyHttp = {
  /** GET with bearer auth. Resolves the parsed body as `unknown`. Rejects with SpotifyError. */
  getJson(url: string): Promise<unknown>;
};

export const SPOTIFY_API_BASE = "https://api.spotify.com/v1";
export const RETRY_LIMIT = 3;
export const MAX_RETRY_AFTER_MS = 5_000;
export const BACKOFF_BASE_MS = 500;
const DEFAULT_RETRY_AFTER_MS = 1_000;
const RETRYABLE_STATUSES = new Set([500, 502, 503, 504]);

/** The only retry loop in the Spotify adapter. */
export function createSpotifyHttp(deps: {
  fetch: FetchLike;
  tokens: AccessTokenSource;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}): SpotifyHttp {
  async function getJson(url: string): Promise<unknown> {
    const session = deps.tokens.authSession();
    let token = await deps.tokens.accessToken();
    let refreshed = false;
    let retries = 0;

    function assertSameSession(): void {
      if (deps.tokens.authSession() !== session) {
        throw new SpotifyError({ kind: "not_authorized" });
      }
    }

    async function backoffOr(failure: SpotifyFailure, cause?: unknown) {
      if (retries === RETRY_LIMIT) {
        throw new SpotifyError(failure, { cause });
      }
      await deps.sleep(BACKOFF_BASE_MS * 2 ** retries);
      retries += 1;
    }

    for (;;) {
      let response: Awaited<ReturnType<FetchLike>>;
      try {
        response = await deps.fetch(url, {
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch (cause) {
        await backoffOr({ kind: "network" }, cause);
        continue;
      }

      const { status } = response;
      if (status >= 200 && status < 300) {
        try {
          return await response.json();
        } catch {
          throw new SpotifyError({ kind: "bad_response" });
        }
      }

      if (status === 401) {
        // Account switch while this GET was in flight: never retry or wipe B.
        assertSameSession();
        if (refreshed) {
          await deps.tokens.disconnect();
          throw new SpotifyError({ kind: "not_authorized" });
        }
        refreshed = true;
        token = await deps.tokens.refreshAfterRejection(token);
        assertSameSession();
        continue;
      }

      if (status === 429) {
        if (isQuotaExceeded(await response.json().catch(() => null))) {
          throw new SpotifyError({ kind: "quota_exceeded" });
        }
        const waitMs = retryAfterMs(
          response.headers.get("Retry-After"),
          deps.now(),
        );
        if (waitMs > MAX_RETRY_AFTER_MS || retries === RETRY_LIMIT) {
          throw new SpotifyError({
            kind: "rate_limited",
            retryAfterMs: waitMs,
          });
        }
        await deps.sleep(waitMs);
        retries += 1;
        continue;
      }

      if (RETRYABLE_STATUSES.has(status)) {
        await backoffOr({ kind: "unavailable" });
        continue;
      }

      throw new SpotifyError(failureForStatus(status));
    }
  }

  return { getJson };
}

/** Seconds or an HTTP-date. Missing or unreadable headers wait one second. */
function retryAfterMs(header: string | null, nowMs: number): number {
  const value = header?.trim() ?? "";
  if (/^\d+$/.test(value)) {
    return Number(value) * 1000;
  }
  const at = Date.parse(value);
  return Number.isNaN(at) ? DEFAULT_RETRY_AFTER_MS : Math.max(0, at - nowMs);
}

function failureForStatus(status: number): SpotifyFailure {
  switch (status) {
    case 403:
      return { kind: "forbidden" };
    case 404:
      return { kind: "not_found" };
    default:
      return { kind: "bad_response" };
  }
}
