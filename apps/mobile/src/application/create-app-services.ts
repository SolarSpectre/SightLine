import {
  InMemoryContentCatalog,
  InMemoryLearnerProfile,
  InMemoryMotivationLedger,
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
} from "../domain";
import type { PracticeEngine, SyncStore } from "../ports";
import { InMemoryPracticeEngine } from "./practice-engine";

export type AppServices = {
  engine: PracticeEngine;
  ledger: InMemoryMotivationLedger;
  learner: InMemoryLearnerProfile;
  catalog: InMemoryContentCatalog;
  sync: SyncStore;
};

export type CreateAppServicesOptions = {
  today?: string;
  now?: () => Date;
  defaultDrillCount?: number;
  /** Injected SyncStore (tests). When omitted, uses in-memory storage. */
  syncStore?: SyncStore;
};

/**
 * DI root: Practice-Core Hub + SyncStore persistence.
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

  const catalog = new InMemoryContentCatalog(pack);
  const learner = new InMemoryLearnerProfile(
    cachedLearner ? { snapshot: cachedLearner } : {},
  );
  const ledger = new InMemoryMotivationLedger({
    today: options.today,
    now: options.now,
    ...(cachedMotivation ? { initialState: cachedMotivation } : {}),
  });

  const persist = () => {
    sync.cacheSet("learnerProfile", learner.get());
    sync.cacheSet("motivation", ledger.getState());
  };
  // Persist hydrated (or fresh) snapshots so a cold start always has keys.
  persist();

  const engine = new InMemoryPracticeEngine(learner, catalog, {
    defaultDrillCount: options.defaultDrillCount ?? 3,
    now: options.now,
    onEvent: (event: PracticeEvent) => {
      ledger.apply(event);
      sync.enqueue(event);
      persist();
    },
  });

  return { engine, ledger, learner, catalog, sync };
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
