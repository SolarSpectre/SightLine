import { nowISO } from "./ids";
import type {
  SongBrowseSource,
  SongTarget,
  SongTargetRecord,
  SpotifyTrackMeta,
} from "./types";

/** Maps a browse source onto the stable SongTarget source fields. */
export function songTargetSourceFields(source: SongBrowseSource): {
  source: SongTarget["source"];
  playlistId?: string;
} {
  if (source.kind === "liked") {
    return { source: "liked" };
  }
  return { source: "playlist", playlistId: source.playlistId };
}

/** Copies nested fields so the record shares no object with the caller. */
export function toSongTargetRecord(
  meta: SpotifyTrackMeta,
  source: SongBrowseSource,
  updatedAt = nowISO(),
): SongTargetRecord {
  const fields = songTargetSourceFields(source);
  return {
    spotifyTrackId: meta.spotifyTrackId,
    uri: meta.uri,
    title: meta.title,
    artists: [...meta.artists],
    imageUrl: meta.imageUrl,
    durationMs: meta.durationMs,
    key: meta.key ? { ...meta.key } : undefined,
    tempoBpm: meta.tempoBpm,
    source: fields.source,
    playlistId: fields.playlistId,
    updatedAt,
  };
}

/** Record plus the ledger's ratio. Copies nested values the same way. */
export function toSongTarget(
  record: SongTargetRecord,
  completionRatio: number,
): SongTarget {
  return {
    spotifyTrackId: record.spotifyTrackId,
    uri: record.uri,
    title: record.title,
    artists: [...record.artists],
    imageUrl: record.imageUrl,
    durationMs: record.durationMs,
    key: record.key ? { ...record.key } : undefined,
    tempoBpm: record.tempoBpm,
    source: record.source,
    playlistId: record.playlistId,
    updatedAt: record.updatedAt,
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
  // Match clampRatio's epsilon so a persisted 0.999… still reads Finished.
  return completionRatio >= 1 - 1e-9 ? "finished" : "active";
}

/** Strip progress fields when hydrating from a SyncStore SongTarget[] cache. */
export function toRecordFromTarget(target: SongTarget): SongTargetRecord {
  return {
    spotifyTrackId: target.spotifyTrackId,
    uri: target.uri,
    title: target.title,
    artists: [...target.artists],
    imageUrl: target.imageUrl,
    durationMs: target.durationMs,
    key: target.key ? { ...target.key } : undefined,
    tempoBpm: target.tempoBpm,
    source: target.source,
    playlistId: target.playlistId,
    updatedAt: target.updatedAt,
  };
}
