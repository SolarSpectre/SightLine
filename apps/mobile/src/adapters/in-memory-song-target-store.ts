import {
  toSongTarget,
  toSongTargetRecord,
  type SongTarget,
  type SongTargetRecord,
  type SpotifyTrackMeta,
} from "../domain";
import type { SongTargetStore } from "../ports";

/**
 * Imported track metadata, keyed by spotifyTrackId in first-import order.
 * Holds no progress: list() and get() join the ledger's ratio at read time.
 */
export class InMemorySongTargetStore implements SongTargetStore {
  private readonly records = new Map<string, SongTargetRecord>();
  private readonly progressOf: (songTargetId: string) => number;

  constructor(deps: { progressOf: (songTargetId: string) => number }) {
    this.progressOf = deps.progressOf;
  }

  list(): SongTarget[] {
    return [...this.records.values()].map((record) =>
      toSongTarget(record, this.progressOf(record.spotifyTrackId)),
    );
  }

  upsertFromSpotify(
    meta: SpotifyTrackMeta[],
    source: SongTarget["source"],
  ): void {
    for (const track of meta) {
      const next = toSongTargetRecord(track, source);
      const previous = this.records.get(track.spotifyTrackId);
      this.records.set(
        track.spotifyTrackId,
        previous ? keepKnownOptionalMeta(previous, next) : next,
      );
    }
  }

  get(id: string): SongTarget | undefined {
    const record = this.records.get(id);
    return record ? toSongTarget(record, this.progressOf(id)) : undefined;
  }
}

/** A later import that omits art, key, or tempo does not erase what an earlier one knew. */
function keepKnownOptionalMeta(
  previous: SongTargetRecord,
  next: SongTargetRecord,
): SongTargetRecord {
  return {
    ...next,
    imageUrl: next.imageUrl ?? previous.imageUrl,
    key: next.key ?? previous.key,
    tempoBpm: next.tempoBpm ?? previous.tempoBpm,
  };
}
