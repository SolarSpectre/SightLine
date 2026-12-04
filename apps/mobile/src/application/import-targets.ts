import type {
  SongBrowseSource,
  SongTarget,
  SpotifyTrackMeta,
} from "../domain";
import { songTargetSourceFields } from "../domain";
import type { SongTargetStore, SpotifyPort } from "../ports";

export const LIKED_BROWSE_LIMIT = 50;

export type BrowsedTracks = {
  source: SongBrowseSource;
  tracks: SpotifyTrackMeta[];
};

export type ImportTargets = {
  /** Fetches tracks for the picker. Writes nothing. Rejects with SpotifyError. */
  browse(source: SongBrowseSource): Promise<BrowsedTracks>;
  /** Upserts the picked tracks and returns them as stored. Ignores ids that are not in `browsed`. */
  importPicked(
    browsed: BrowsedTracks,
    pickedTrackIds: readonly string[],
  ): SongTarget[];
};

/** Turns browsed Spotify tracks into song targets. Emits no PracticeEvent; progress stays with the ledger. */
export function createImportTargets(deps: {
  spotify: Pick<SpotifyPort, "fetchLiked" | "fetchPlaylistTracks">;
  songs: SongTargetStore;
  /** Optional hook after import so SyncStore can persist songTargets. */
  onSongsChanged?: () => void;
}): ImportTargets {
  return {
    async browse(source) {
      const tracks =
        source.kind === "liked"
          ? await deps.spotify.fetchLiked(LIKED_BROWSE_LIMIT)
          : await deps.spotify.fetchPlaylistTracks(source.playlistId);
      return { source, tracks };
    },

    importPicked(browsed, pickedTrackIds) {
      const picked = new Set(pickedTrackIds);
      const tracks = browsed.tracks.filter((t) => picked.has(t.spotifyTrackId));
      const fields = songTargetSourceFields(browsed.source);
      deps.songs.upsertFromSpotify(
        tracks,
        fields.source,
        fields.playlistId,
      );
      deps.onSongsChanged?.();
      return tracks.flatMap((t) => deps.songs.get(t.spotifyTrackId) ?? []);
    },
  };
}
