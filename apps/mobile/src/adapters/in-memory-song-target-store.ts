import {
  toRecordFromTarget,
  toSongTarget,
  toSongTargetRecord,
  type SongBrowseSource,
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

  constructor(deps: {
    progressOf: (songTargetId: string) => number;
    initial?: readonly SongTarget[] | readonly SongTargetRecord[];
  }) {
    this.progressOf = deps.progressOf;
    if (deps.initial) {
      this.replaceAll(deps.initial);
    }
  }

  list(): SongTarget[] {
    return [...this.records.values()].map((record) =>
      toSongTarget(record, this.progressOf(record.spotifyTrackId)),
    );
  }

  upsertFromSpotify(
    meta: SpotifyTrackMeta[],
    source: SongTarget["source"] | SongBrowseSource,
    playlistId?: string,
  ): void {
    const browse = normalizeBrowseSource(source, playlistId);
    for (const track of meta) {
      // Never store blank titles — SyncStore rejects them and would wedge practice.
      const title =
        track.title.trim().length > 0 ? track.title : "Untitled track";
      const next = toSongTargetRecord({ ...track, title }, browse);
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

  /** Replace all records (used when hydrating from SyncStore). Keeps list order. */
  replaceAll(
    targets: readonly SongTarget[] | readonly SongTargetRecord[],
  ): void {
    this.records.clear();
    for (const target of targets) {
      const record =
        "completionRatio" in target
          ? toRecordFromTarget(target)
          : {
              ...target,
              artists: [...target.artists],
              key: target.key ? { ...target.key } : undefined,
            };
      this.records.set(record.spotifyTrackId, record);
    }
  }
}

function normalizeBrowseSource(
  source: SongTarget["source"] | SongBrowseSource,
  playlistId?: string,
): SongBrowseSource {
  if (typeof source === "string") {
    if (source === "playlist") {
      const id = playlistId?.trim() ?? "";
      // Empty playlistId fails SyncStore's non-empty optional; treat as liked.
      return id.length > 0
        ? { kind: "playlist", playlistId: id }
        : { kind: "liked" };
    }
    return { kind: "liked" };
  }
  if (source.kind === "playlist") {
    const id = source.playlistId.trim();
    return id.length > 0
      ? { kind: "playlist", playlistId: id }
      : { kind: "liked" };
  }
  return source;
}

/** A later import that omits art, key, or tempo does not erase what an earlier one knew. */
function keepKnownOptionalMeta(
  previous: SongTargetRecord,
  next: SongTargetRecord,
): SongTargetRecord {
  return {
    ...next,
    // Blank Spotify names become "Untitled track" — never clobber a known title.
    title:
      next.title === "Untitled track" && previous.title !== "Untitled track"
        ? previous.title
        : next.title,
    imageUrl: next.imageUrl ?? previous.imageUrl,
    key: next.key ?? previous.key,
    tempoBpm: next.tempoBpm ?? previous.tempoBpm,
    uri: next.uri ?? previous.uri,
    updatedAt: next.updatedAt ?? previous.updatedAt,
  };
}
