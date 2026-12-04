import type { SongTarget, SpotifyFailure, SpotifyTrackMeta } from "../domain";

/** What the Songs screen tells the learner for each failure. Null means say nothing. */
export function spotifyFailureMessage(failure: SpotifyFailure): string | null {
  switch (failure.kind) {
    case "auth_cancelled":
      return null;
    case "auth_failed":
      return "Couldn't connect to Spotify. Try again.";
    case "not_authorized":
      return "Spotify signed you out. Connect again to browse.";
    case "forbidden":
      return "This Spotify account can't open that. Ask the app owner to add you as a tester, or pick a playlist you own.";
    case "not_found":
      return "That playlist is gone. Pick another one.";
    case "rate_limited":
      return `Spotify is busy. Try again in ${Math.max(1, Math.ceil(failure.retryAfterMs / 1000))} s.`;
    case "quota_exceeded":
      return "Spotify's limit for this app is used up. Try again later.";
    case "network":
      return "You're offline. Check your connection and try again.";
    case "timeout":
      return "Spotify took too long to answer. Try again.";
    case "unavailable":
      return "Spotify is having trouble. Try again in a moment.";
    case "bad_response":
      return "Spotify sent something unexpected. Try again.";
    case "playback_unavailable":
      return "Spotify can't play that here.";
  }
}

export function songProgressLabel(
  target: Pick<SongTarget, "practiceStatus" | "completionRatio">,
): string {
  switch (target.practiceStatus) {
    case "queued":
      return "Not started";
    case "active":
      return `${Math.min(99, Math.max(1, Math.floor(target.completionRatio * 100)))}% learned`;
    case "finished":
      return "Finished";
  }
}

const PITCH_CLASS_NAMES = [
  "C",
  "D♭",
  "D",
  "E♭",
  "E",
  "F",
  "F♯",
  "G",
  "A♭",
  "A",
  "B♭",
  "B",
];

/** "D major · 120 BPM", or whichever half is known, or null. */
export function keyTempoLabel(
  meta: Pick<SpotifyTrackMeta, "key" | "tempoBpm">,
): string | null {
  const parts: string[] = [];
  const keyName = meta.key ? PITCH_CLASS_NAMES[meta.key.pitchClass] : undefined;
  if (meta.key && keyName) {
    parts.push(`${keyName} ${meta.key.mode}`);
  }
  if (meta.tempoBpm) {
    parts.push(`${Math.round(meta.tempoBpm)} BPM`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}
