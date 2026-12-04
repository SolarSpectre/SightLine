import { isSpotifyError } from "../domain";
import { spotifyFailureMessage } from "./songs-display";

export type SongsNotice = { tone: "error" | "info"; text: string };

/**
 * Maps any library/auth failure into UI copy. Non-SpotifyError values stay
 * recoverable — they must never escape as unhandled rejections from Songs.
 */
export function songsFailureNotice(error: unknown): {
  signedOut: boolean;
  notice: SongsNotice | null;
} {
  if (!isSpotifyError(error)) {
    return {
      signedOut: false,
      notice: {
        tone: "error",
        text: "Something went wrong loading Spotify. Try again.",
      },
    };
  }
  const text = spotifyFailureMessage(error.failure);
  return {
    signedOut: error.failure.kind === "not_authorized",
    notice: text ? { tone: "error", text } : null,
  };
}

/** First-load library failure → Retry (failed) or Connect (disconnected). */
export function connectionAfterLibraryError(
  error: unknown,
): "disconnected" | "failed" {
  return songsFailureNotice(error).signedOut ? "disconnected" : "failed";
}
