import {
  InMemoryContentCatalog,
  InMemoryLearnerProfile,
  InMemoryMotivationLedger,
  loadContentPackV1,
} from "../adapters";
import type { MotivationLedger, PracticeEngine } from "../ports";
import { InMemoryPracticeEngine } from "./practice-engine";

export type AppServices = {
  engine: PracticeEngine;
  ledger: MotivationLedger;
  learner: InMemoryLearnerProfile;
  catalog: InMemoryContentCatalog;
};

/**
 * DI root: wires Practice-Core Hub with in-memory adapters.
 * UI imports this (or a test double), never adapters directly beyond here.
 */
export function createAppServices(options?: {
  today?: string;
  now?: () => Date;
  defaultDrillCount?: number;
}): AppServices {
  const pack = loadContentPackV1();
  const catalog = new InMemoryContentCatalog(pack);
  const learner = new InMemoryLearnerProfile();
  const ledger = new InMemoryMotivationLedger({
    today: options?.today,
    now: options?.now,
  });
  const engine = new InMemoryPracticeEngine(learner, catalog, {
    defaultDrillCount: options?.defaultDrillCount ?? 3,
    now: options?.now,
    onEvent: (event) => {
      ledger.apply(event);
    },
  });
  return { engine, ledger, learner, catalog };
}
