import type { SongTarget, SpotifyTrackMeta } from "../domain";

/**
 * Imported track metadata list.
 * Does NOT own completionRatio writes — MotivationLedger does via applyEvent.
 */
export interface SongTargetStore {
  list(): SongTarget[];
  upsertFromSpotify(
    meta: SpotifyTrackMeta[],
    source: SongTarget["source"],
    playlistId?: string,
  ): void;
  get(id: string): SongTarget | undefined;
}
