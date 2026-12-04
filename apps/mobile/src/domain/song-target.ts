import type {
  SongSource,
  SongTarget,
  SongTargetRecord,
  SpotifyTrackMeta,
} from "./types";

/** Copies `artists`, `key`, and `source`, so the record shares no object with the caller. */
export function toSongTargetRecord(
  meta: SpotifyTrackMeta,
  source: SongSource,
): SongTargetRecord {
  return {
    spotifyTrackId: meta.spotifyTrackId,
    uri: meta.uri,
    title: meta.title,
    artists: [...meta.artists],
    imageUrl: meta.imageUrl,
    durationMs: meta.durationMs,
    key: meta.key ? { ...meta.key } : undefined,
    tempoBpm: meta.tempoBpm,
    source: { ...source },
  };
}

/** Record plus the ledger's ratio. Copies nested values the same way. */
export function toSongTarget(
  record: SongTargetRecord,
  completionRatio: number,
): SongTarget {
  return {
    ...toSongTargetRecord(record, record.source),
    practiceStatus: practiceStatusFor(completionRatio),
    completionRatio,
  };
}

export function practiceStatusFor(
  completionRatio: number,
): SongTarget["practiceStatus"] {
  if (completionRatio <= 0) {
    return "queued";
  }
  return completionRatio >= 1 ? "finished" : "active";
}
