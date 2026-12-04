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
import type {
  LearnerSnapshot,
  MotivationState,
  PracticeEvent,
  SkillEstimate,
  SongTarget,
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
    sync.cacheSet("learnerProfile", learner.get());
    sync.cacheSet("motivation", ledger.getState());
    sync.cacheSet("songTargets", songs.list());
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
        ledger.replaceState(diskMotivation);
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

function preferEstimate(
  candidate: SkillEstimate,
  prior: SkillEstimate,
): boolean {
  if (candidate.updatedAt !== prior.updatedAt) {
    return candidate.updatedAt > prior.updatedAt;
  }
  return candidate.samples >= prior.samples;
}
