import {
  SpotifyError,
  type SpotifyPlaylistMeta,
  type SpotifyTrackMeta,
} from "../../domain";
import type { SpotifyPort } from "../../ports";
import { NO_PLAYBACK, type SpotifyPlayback } from "./deep-link-playback";
import type { AuthBrowser, PkceCrypto } from "./pkce";
import { createSpotifyAuth } from "./spotify-auth";
import {
  createSpotifyHttp,
  SPOTIFY_API_BASE,
  type FetchLike,
} from "./spotify-http";
import {
  parseCurrentUserId,
  parsePage,
  type Page,
  parsePlaylist,
  parsePlaylistItem,
  parseSavedTrack,
} from "./spotify-wire";
import type { TokenStore } from "./token-store";

export const PAGE_SIZE = 50;
export const PLAYLIST_TRACK_CAP = 500;
export const PLAYLIST_LIST_CAP = 200;
/** Stops a paging loop whose pages keep coming back empty after filtering. */
export const MAX_PAGES = 20;

export type WebApiSpotifyPortDeps = {
  clientId: string;
  redirectUri: string;
  tokenStore: TokenStore;
  authBrowser: AuthBrowser;
  pkceCrypto: PkceCrypto;
  fetch: FetchLike;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  playback?: SpotifyPlayback;
};

/** Spotify Web API port. Imports nothing from Expo or React Native. */
export function createWebApiSpotifyPort(
  deps: WebApiSpotifyPortDeps,
): SpotifyPort {
  const auth = createSpotifyAuth(deps);
  const http = createSpotifyHttp({
    fetch: deps.fetch,
    tokens: auth,
    sleep: deps.sleep,
    now: deps.now,
  });
  const playback = deps.playback ?? NO_PLAYBACK;

  /** The bearer token never leaves SPOTIFY_API_BASE. */
  async function collect<T>(
    firstUrl: string,
    parseItem: (raw: unknown) => T | null,
    max: number,
  ): Promise<T[]> {
    const items: T[] = [];
    const seenUrls = new Set<string>();
    let url: string | null = firstUrl;
    while (
      url !== null &&
      items.length < max &&
      seenUrls.size < MAX_PAGES &&
      !seenUrls.has(url)
    ) {
      if (!isSpotifyApiUrl(url)) {
        throw new SpotifyError({ kind: "bad_response" });
      }
      seenUrls.add(url);
      const page: Page<T> = parsePage(await http.getJson(url), parseItem);
      items.push(...page.items);
      url = page.next;
    }
    return items.slice(0, max);
  }

  async function fetchLiked(limit: number): Promise<SpotifyTrackMeta[]> {
    const max = Math.floor(limit);
    if (!(max > 0)) {
      return [];
    }
    return collect(
      `${SPOTIFY_API_BASE}/me/tracks?limit=${Math.min(PAGE_SIZE, max)}`,
      parseSavedTrack,
      max,
    );
  }

  async function fetchPlaylistTracks(
    playlistId: string,
  ): Promise<SpotifyTrackMeta[]> {
    const seenIds = new Set<string>();
    return collect(
      `${SPOTIFY_API_BASE}/playlists/${encodeURIComponent(playlistId)}/items?limit=${PAGE_SIZE}`,
      (raw) => {
        const track = parsePlaylistItem(raw);
        if (!track || seenIds.has(track.spotifyTrackId)) {
          return null;
        }
        seenIds.add(track.spotifyTrackId);
        return track;
      },
      PLAYLIST_TRACK_CAP,
    );
  }

  /** Asks for the user id on every call, so a reconnect as another account never filters by a stale id. */
  async function listPlaylists(): Promise<SpotifyPlaylistMeta[]> {
    const userId = parseCurrentUserId(
      await http.getJson(`${SPOTIFY_API_BASE}/me`),
    );
    return collect(
      `${SPOTIFY_API_BASE}/me/playlists?limit=${PAGE_SIZE}`,
      (raw) => parsePlaylist(raw, userId),
      PLAYLIST_LIST_CAP,
    );
  }

  return {
    authorize: auth.connect,
    isAuthorized: auth.isAuthorized,
    disconnect: auth.disconnect,
    listPlaylists,
    fetchLiked,
    fetchPlaylistTracks,
    play: (trackId) => playback.play(trackId),
    pause: () => playback.pause(),
    isPlaybackAvailable: () => playback.isPlaybackAvailable(),
  };
}

/** Accepts `/v1/...` with or without a trailing slash on the origin check. */
export function isSpotifyApiUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" &&
      parsed.hostname === "api.spotify.com" &&
      (parsed.pathname === "/v1" || parsed.pathname.startsWith("/v1/"))
    );
  } catch {
    return false;
  }
}
