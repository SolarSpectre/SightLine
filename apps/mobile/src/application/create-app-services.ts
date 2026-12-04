import {
  InMemoryContentCatalog,
  InMemoryLearnerProfile,
  InMemoryMotivationLedger,
  InMemorySongTargetStore,
  StorageSyncStore,
  loadContentPackV1,
  type ContentPack,
} from "../adapters";
import { InMemorySyncStorage } from "../adapters/sync-store/in-memory-sync-storage";
import { StubSyncTransport } from "../adapters/sync-store/stub-sync-transport";
import {
  consecutiveDay,
  type LearnerSnapshot,
  type MotivationState,
  type PracticeEvent,
  type SkillEstimate,
  type SongTarget,
} from "../domain";
import type { PracticeEngine, SongTargetStore, SyncStore } from "../ports";
import { createImportTargets, type ImportTargets } from "./import-targets";
import { InMemoryPracticeEngine } from "./practice-engine";
import { demoSpotify, type SpotifySelection } from "./select-spotify-port";

export type AppServices = {
  engine: PracticeEngine;
  ledger: InMemoryMotivationLedger;
  learner: InMemoryLearnerProfile;
  catalog: InMemoryContentCatalog;
  sync: SyncStore;
  spotify: SpotifySelection;
  songs: SongTargetStore;
  importTargets: ImportTargets;
};

export type CreateAppServicesOptions = {
  today?: string;
  now?: () => Date;
  defaultDrillCount?: number;
  /** Injected SyncStore (tests). When omitted, uses in-memory storage. */
  syncStore?: SyncStore;
  /** Injected Spotify selection (tests / Expo live). Defaults to demo library. */
  spotify?: SpotifySelection;
};

/**
 * DI root: Practice-Core Hub + SyncStore persistence + Spotify song targets.
 * UI imports this (or a test double), never adapters directly beyond here.
 */
export function createAppServices(
  options: CreateAppServicesOptions = {},
): AppServices {
  const sync =
    options.syncStore ??
    new StorageSyncStore({
      storage: new InMemorySyncStorage(),
      transport: new StubSyncTransport(),
    });

  const pack = loadContentPackV1();
  ensureContentCached(sync, pack);

  const cachedLearner = sync.cacheGet<LearnerSnapshot>("learnerProfile");
  const cachedMotivation = sync.cacheGet<MotivationState>("motivation");
  const cachedSongs = sync.cacheGet<SongTarget[]>("songTargets") ?? [];

  const catalog = new InMemoryContentCatalog(pack);
  const learner = new InMemoryLearnerProfile(
    cachedLearner ? { snapshot: cachedLearner } : {},
  );
  const ledger = new InMemoryMotivationLedger({
    today: options.today,
    now: options.now,
    ...(cachedMotivation ? { initialState: cachedMotivation } : {}),
  });

  const songs = new InMemorySongTargetStore({
    progressOf: (id) => ledger.songProgress(id),
    initial: cachedSongs,
  });

  const persist = () => {
    const diskLearner = sync.cacheGet<LearnerSnapshot>("learnerProfile");
    if (diskLearner) {
      learner.replaceSnapshot(mergeLearnerSnapshots(diskLearner, learner.get()));
    }
    // Pull peer-tab motivation before write so an older tab's import cannot
    // zero song progress another tab just earned.
    const diskMotivation = sync.cacheGet<MotivationState>("motivation");
    if (diskMotivation) {
      ledger.replaceState(
        mergeMotivationStates(diskMotivation, ledger.getState()),
      );
      ledger.today();
    }
    // Pull peer-tab imports before write so an older empty tab cannot wipe songs.
    const diskSongs = sync.cacheGet<SongTarget[]>("songTargets") ?? [];
    const mergedSongs = persistableSongTargets(
      mergeSongTargets(diskSongs, songs.list()),
    );
    songs.replaceAll(mergedSongs);
    // Shape-safe writes: never let a cacheSet shape throw wedge practice.
    try {
      sync.cacheSet("learnerProfile", learner.get());
      sync.cacheSet("motivation", ledger.getState());
      sync.cacheSet("songTargets", mergedSongs);
    } catch {
      // Quota / shape: memory stays coherent; SyncStore may lag until next persist.
    }
  };

  // Force day-roll into memory, then persist so a boot-only read cannot leave
  // yesterday's met goal on disk for the next cold start.
  ledger.today();
  persist();

  const engine = new InMemoryPracticeEngine(learner, catalog, {
    defaultDrillCount: options.defaultDrillCount ?? 3,
    now: options.now,
    onEvent: (event: PracticeEvent) => {
      // Pull peer-tab motivation before apply so later persist does not clobber.
      const diskMotivation = sync.cacheGet<MotivationState>("motivation");
      if (diskMotivation) {
        ledger.replaceState(
          mergeMotivationStates(diskMotivation, ledger.getState()),
        );
        ledger.today();
      }
      // Enqueue first: a storage failure must not leave ledger ahead of disk.
      sync.enqueue(event);
      ledger.apply(event);
      persist();
    },
  });

  const spotify = options.spotify ?? demoSpotify();
  const importTargets = createImportTargets({
    spotify: spotify.port,
    songs,
    onSongsChanged: persist,
  });

  return {
    engine,
    ledger,
    learner,
    catalog,
    sync,
    spotify,
    songs,
    importTargets,
  };
}

/** Mark onboarding done so restarts can open on Home. */
export function markOnboardingComplete(sync: SyncStore): void {
  sync.cacheSet("onboardingComplete", true);
}

export function isOnboardingComplete(sync: SyncStore): boolean {
  return sync.cacheGet<boolean>("onboardingComplete") === true;
}

function ensureContentCached(sync: SyncStore, pack: ContentPack): void {
  const version = sync.cacheGet<string>("contentVersion");
  if (version !== pack.contentVersion) {
    sync.cacheSet("contentPack", pack);
    sync.cacheSet("contentVersion", pack.contentVersion);
  }
}

/** Prefer local instrument; merge skill estimates by latest updatedAt / samples. */
export function mergeLearnerSnapshots(
  disk: LearnerSnapshot,
  local: LearnerSnapshot,
): LearnerSnapshot {
  const bySkill = new Map<string, SkillEstimate>();
  for (const estimate of disk.estimates) {
    bySkill.set(String(estimate.skillId), { ...estimate });
  }
  for (const estimate of local.estimates) {
    const key = String(estimate.skillId);
    const prior = bySkill.get(key);
    if (!prior || preferEstimate(estimate, prior)) {
      bySkill.set(key, { ...estimate });
    }
  }
  return {
    userId: local.userId,
    instrument: local.instrument,
    dailyGoalMinutes: local.dailyGoalMinutes,
    estimates: [...bySkill.values()],
  };
}

/**
 * Union disk + local song targets by spotifyTrackId.
 * Fresher `updatedAt` wins metadata (source/playlistId) so an older tab cannot
 * revert a peer re-import; disk-only imports survive an empty local list.
 */
export function mergeSongTargets(
  disk: readonly SongTarget[],
  local: readonly SongTarget[],
): SongTarget[] {
  const byId = new Map<string, SongTarget>();
  for (const song of disk) {
    byId.set(song.spotifyTrackId, song);
  }
  for (const song of local) {
    const prior = byId.get(song.spotifyTrackId);
    byId.set(
      song.spotifyTrackId,
      prior ? preferFresherSongMeta(prior, song) : song,
    );
  }
  const out: SongTarget[] = [];
  const seen = new Set<string>();
  for (const song of [...disk, ...local]) {
    if (seen.has(song.spotifyTrackId)) {
      continue;
    }
    seen.add(song.spotifyTrackId);
    out.push(byId.get(song.spotifyTrackId)!);
  }
  return out;
}

/** Prefer the record with the newer metadata stamp; missing stamp sorts oldest. */
export function preferFresherSongMeta(
  a: SongTarget,
  b: SongTarget,
): SongTarget {
  const aAt = a.updatedAt ?? "";
  const bAt = b.updatedAt ?? "";
  if (aAt === bAt) {
    return b;
  }
  return aAt > bAt ? a : b;
}

/**
 * Union peer-tab motivation: keep the higher song ratio / daily minutes so an
 * older tab's import cannot zero progress another tab just earned.
 * Across day rolls, preserve max(best) and the later lastMetDate so a tab left
 * open overnight cannot wipe a peer streak earned yesterday.
 */
export function mergeMotivationStates(
  disk: MotivationState,
  local: MotivationState,
): MotivationState {
  const songCompletion: Record<string, number> = { ...disk.songCompletion };
  for (const [id, ratio] of Object.entries(local.songCompletion)) {
    songCompletion[id] = Math.max(songCompletion[id] ?? 0, ratio);
  }

  const lastMetDate = laterDate(
    disk.streak.lastMetDate,
    local.streak.lastMetDate,
  );
  const best = Math.max(disk.streak.best, local.streak.best);

  if (disk.daily.date === local.daily.date) {
    const completedMinutes = Math.max(
      disk.daily.completedMinutes,
      local.daily.completedMinutes,
    );
    return {
      daily: {
        ...local.daily,
        completedMinutes,
        met:
          disk.daily.met ||
          local.daily.met ||
          completedMinutes >= local.daily.goalMinutes,
      },
      streak: {
        current: Math.max(disk.streak.current, local.streak.current),
        best,
        lastMetDate,
      },
      songCompletion,
    };
  }

  // Newer calendar day owns the daily bucket. Inherit the older tab's current
  // streak only when its lastMetDate is consecutive to today (overnight peer);
  // a multi-day gap must not resurrect current.
  const newer = local.daily.date > disk.daily.date ? local : disk;
  const older = local.daily.date > disk.daily.date ? disk : local;
  let current = newer.streak.current;
  if (
    consecutiveDay(older.streak.lastMetDate, newer.daily.date) ||
    older.streak.lastMetDate === newer.daily.date
  ) {
    current = Math.max(current, older.streak.current);
  }
  return {
    daily: { ...newer.daily },
    streak: { current, best, lastMetDate },
    songCompletion,
  };
}

function laterDate(a: string | null, b: string | null): string | null {
  if (a == null) {
    return b;
  }
  if (b == null) {
    return a;
  }
  return a > b ? a : b;
}

/**
 * Normalize + drop records that would fail SyncStore's songTargets shape.
 * Empty playlistId is omitted (optional non-empty); whitespace ids/titles drop.
 */
export function persistableSongTargets(
  targets: readonly SongTarget[],
): SongTarget[] {
  const out: SongTarget[] = [];
  for (const song of targets) {
    const normalized = normalizeSongTargetForPersist(song);
    if (normalized) {
      out.push(normalized);
    }
  }
  return out;
}

/** Mirror SyncStore isSongTarget invariants at the DI boundary. */
export function normalizeSongTargetForPersist(
  song: SongTarget,
): SongTarget | null {
  const spotifyTrackId = song.spotifyTrackId.trim();
  const title = song.title.trim();
  if (spotifyTrackId.length === 0 || title.length === 0) {
    return null;
  }
  if (!Number.isFinite(song.durationMs) || song.durationMs < 0) {
    return null;
  }
  if (
    song.tempoBpm !== undefined &&
    (!Number.isFinite(song.tempoBpm) || song.tempoBpm <= 0)
  ) {
    return null;
  }
  if (song.key) {
    if (
      !Number.isInteger(song.key.pitchClass) ||
      song.key.pitchClass < 0 ||
      song.key.pitchClass > 11 ||
      (song.key.mode !== "major" && song.key.mode !== "minor")
    ) {
      return null;
    }
  }
  if (
    song.completionRatio !== undefined &&
    (!Number.isFinite(song.completionRatio) ||
      song.completionRatio < 0 ||
      song.completionRatio > 1)
  ) {
    return null;
  }
  if (
    song.updatedAt !== undefined &&
    (typeof song.updatedAt !== "string" ||
      Number.isNaN(Date.parse(song.updatedAt)))
  ) {
    return null;
  }
  const playlistId = song.playlistId?.trim();
  const artists = song.artists.filter((a) => typeof a === "string");
  return {
    ...song,
    spotifyTrackId,
    title,
    artists,
    ...(playlistId && playlistId.length > 0 ? { playlistId } : { playlistId: undefined }),
    ...(song.imageUrl?.trim() ? { imageUrl: song.imageUrl.trim() } : {}),
    ...(song.uri?.trim() ? { uri: song.uri.trim() } : {}),
  };
}

function preferEstimate(
  candidate: SkillEstimate,
  prior: SkillEstimate,
): boolean {
  if (candidate.updatedAt !== prior.updatedAt) {
    return candidate.updatedAt > prior.updatedAt;
  }
  return candidate.samples >= prior.samples;
}
