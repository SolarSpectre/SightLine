import {
  SpotifyError,
  type SpotifyPlaylistMeta,
  type SpotifyTrackMeta,
} from "../../domain";
import type { SpotifyTokens } from "./token-store";

export type Page<T> = { items: T[]; next: string | null };

type JsonObject = { [key: string]: unknown };

const MIN_IMAGE_WIDTH = 200;

/** Rejects with bad_response when `items` or `next` is malformed. Drops entries whose parser returns null. */
export function parsePage<T>(
  json: unknown,
  parseItem: (raw: unknown) => T | null,
): Page<T> {
  if (!isObject(json) || !Array.isArray(json.items)) {
    throw badResponse();
  }
  const { next } = json;
  if (next !== null && next !== undefined && typeof next !== "string") {
    throw badResponse();
  }
  const items: T[] = [];
  for (const raw of json.items) {
    const item = parseItem(raw);
    if (item !== null) {
      items.push(item);
    }
  }
  return { items, next: typeof next === "string" ? next : null };
}

export function parseSavedTrack(raw: unknown): SpotifyTrackMeta | null {
  return isObject(raw) ? parseTrack(raw.track) : null;
}

/** Reads `item`, falling back to the deprecated `track` key. */
export function parsePlaylistItem(raw: unknown): SpotifyTrackMeta | null {
  if (!isObject(raw) || raw.is_local === true) {
    return null;
  }
  return parseTrack(raw.item ?? raw.track);
}

/** Null when the current user neither owns the playlist nor collaborates on it. */
export function parsePlaylist(
  raw: unknown,
  currentUserId: string,
): SpotifyPlaylistMeta | null {
  if (!isObject(raw)) {
    return null;
  }
  const { id, name, owner, collaborative } = raw;
  if (!isNonEmptyString(id) || typeof name !== "string") {
    return null;
  }
  const ownerId = isObject(owner) ? owner.id : undefined;
  if (ownerId !== currentUserId && collaborative !== true) {
    return null;
  }
  const imageUrl = pickImageUrl(raw.images);
  return {
    playlistId: id,
    name,
    trackCount: totalOf(raw.items) ?? totalOf(raw.tracks) ?? 0,
    ...(imageUrl ? { imageUrl } : {}),
  };
}

export function parseCurrentUserId(json: unknown): string {
  if (!isObject(json) || !isNonEmptyString(json.id)) {
    throw badResponse();
  }
  return json.id;
}

/** A refresh grant may omit `refresh_token`; the previous one stays valid then. */
export function parseTokenGrant(
  json: unknown,
  nowMs: number,
  previousRefreshToken?: string,
): SpotifyTokens {
  if (!isObject(json)) {
    throw badResponse();
  }
  const { access_token, expires_in, refresh_token } = json;
  const refreshToken = isNonEmptyString(refresh_token)
    ? refresh_token
    : previousRefreshToken;
  if (
    !isNonEmptyString(access_token) ||
    typeof expires_in !== "number" ||
    refreshToken === undefined
  ) {
    throw badResponse();
  }
  return {
    accessToken: access_token,
    refreshToken,
    expiresAtMs: nowMs + expires_in * 1000,
  };
}

/** Development Mode quota 429s say so in the body; waiting does not help them. */
export function isQuotaExceeded(json: unknown): boolean {
  if (!isObject(json)) {
    return false;
  }
  const reason = isObject(json.error) ? json.error.reason : json.reason;
  return reason === "QUOTA_EXCEEDED";
}

export function isInvalidGrant(json: unknown): boolean {
  return isObject(json) && json.error === "invalid_grant";
}

function parseTrack(raw: unknown): SpotifyTrackMeta | null {
  if (!isObject(raw) || raw.type !== "track" || raw.is_local === true) {
    return null;
  }
  const { id, uri, name, duration_ms, artists } = raw;
  if (
    typeof id !== "string" ||
    id.trim().length === 0 ||
    typeof uri !== "string" ||
    uri.trim().length === 0 ||
    typeof name !== "string" ||
    typeof duration_ms !== "number" ||
    !Number.isFinite(duration_ms) ||
    duration_ms < 0 ||
    !Array.isArray(artists)
  ) {
    return null;
  }
  const artistNames = artists.flatMap((artist) =>
    isObject(artist) && typeof artist.name === "string" ? [artist.name] : [],
  );
  if (artistNames.length !== artists.length) {
    return null;
  }
  const imageUrl = pickImageUrl(isObject(raw.album) ? raw.album.images : null);
  // SyncStore requires a non-empty title; blank Spotify names get a fallback.
  const title = name.trim().length > 0 ? name : "Untitled track";
  return {
    spotifyTrackId: id.trim(),
    uri: uri.trim(),
    title,
    artists: artistNames,
    durationMs: duration_ms,
    ...(imageUrl ? { imageUrl } : {}),
  };
}

/** Smallest image at least 200 px wide, else the first image. */
function pickImageUrl(images: unknown): string | undefined {
  if (!Array.isArray(images)) {
    return undefined;
  }
  const valid = images.flatMap((image) =>
    isObject(image) && isNonEmptyString(image.url)
      ? [
          {
            url: image.url,
            width: typeof image.width === "number" ? image.width : 0,
          },
        ]
      : [],
  );
  const wideEnough = valid
    .filter((image) => image.width >= MIN_IMAGE_WIDTH)
    .sort((a, b) => a.width - b.width);
  return (wideEnough[0] ?? valid[0])?.url;
}

function totalOf(value: unknown): number | undefined {
  return isObject(value) && typeof value.total === "number"
    ? value.total
    : undefined;
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function badResponse(): SpotifyError {
  return new SpotifyError({ kind: "bad_response" });
}
