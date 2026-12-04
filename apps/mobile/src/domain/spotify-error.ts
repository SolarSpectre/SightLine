/** Every Spotify-side failure a SpotifyPort can reject with. Each kind maps to one caller reaction. */
export type SpotifyFailure =
  | { kind: "auth_cancelled" }
  | { kind: "auth_failed" }
  | { kind: "not_authorized" }
  | { kind: "forbidden" }
  | { kind: "not_found" }
  | { kind: "rate_limited"; retryAfterMs: number }
  | { kind: "quota_exceeded" }
  | { kind: "network" }
  | { kind: "timeout" }
  | { kind: "unavailable" }
  | { kind: "bad_response" }
  | { kind: "playback_unavailable" };

/** Messages and causes never carry a token, an auth code, or a PKCE verifier. */
export class SpotifyError extends Error {
  readonly failure: SpotifyFailure;

  constructor(failure: SpotifyFailure, options?: { cause?: unknown }) {
    super(`Spotify: ${failure.kind}`, options);
    this.name = "SpotifyError";
    this.failure = failure;
  }
}

export function isSpotifyError(error: unknown): error is SpotifyError {
  return error instanceof SpotifyError;
}
