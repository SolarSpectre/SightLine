import type { SpotifyPlaylistMeta, SpotifyTrackMeta } from "../domain";

/**
 * Spotify auth, metadata fetch, and playback hand-off.
 * Never downloads audio bytes.
 * Every method rejects with SpotifyError for Spotify-side failures.
 */
export interface SpotifyPort {
  /** Runs the consent flow every time and replaces stored tokens on success. */
  authorize(): Promise<void>;
  /** True when tokens are stored. Makes no network call. */
  isAuthorized(): Promise<boolean>;
  /** Forgets tokens. Imported song targets stay. Safe to call twice. */
  disconnect(): Promise<void>;
  /** Playlists whose tracks this account can read, at most 200. */
  listPlaylists(): Promise<SpotifyPlaylistMeta[]>;
  /** Newest first, at most `limit`. */
  fetchLiked(limit: number): Promise<SpotifyTrackMeta[]>;
  /** Playlist order, duplicates removed, at most 500. */
  fetchPlaylistTracks(playlistId: string): Promise<SpotifyTrackMeta[]>;
  /** Opens the track in Spotify when playback is available. */
  play(trackId: string): Promise<void>;
  pause(): Promise<void>;
  isPlaybackAvailable(): Promise<boolean>;
}
