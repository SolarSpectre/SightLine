import type { SpotifyTrackMeta } from "../domain";

/**
 * Spotify auth, metadata fetch, and App Remote playback.
 * Never downloads audio bytes.
 */
export interface SpotifyPort {
  authorize(): Promise<void>;
  fetchLiked(limit: number): Promise<SpotifyTrackMeta[]>;
  fetchPlaylistTracks(playlistId: string): Promise<SpotifyTrackMeta[]>;
  /** App Remote; requires Spotify installed + Premium for full control. */
  play(trackId: string): Promise<void>;
  pause(): Promise<void>;
  isPlaybackAvailable(): Promise<boolean>;
}
