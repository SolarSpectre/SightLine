import {
  DEFAULT_DAILY_GOAL_MINUTES,
  applyAttemptsToEstimates,
  asUserId,
  type Attempt,
  type DrillSpec,
  type Instrument,
  type LearnerSnapshot,
  type SkillId,
} from "../domain";
import type { LearnerProfile } from "../ports";

export type InMemoryLearnerProfileOptions = {
  userId?: string;
  instrument?: Instrument;
  dailyGoalMinutes?: number;
  estimates?: LearnerSnapshot["estimates"];
};

/**
 * Device-local in-memory LearnerProfile.
 * Sole writer of skill estimates; PracticeEngine registers drills so attempts
 * can resolve skillIds without coupling the port to ContentCatalog.
 */
export class InMemoryLearnerProfile implements LearnerProfile {
  private snapshot: LearnerSnapshot;
  private readonly skillIdsByDrill = new Map<string, readonly SkillId[]>();

  constructor(options: InMemoryLearnerProfileOptions = {}) {
    this.snapshot = {
      userId: asUserId(options.userId ?? "local-user"),
      instrument: options.instrument ?? "piano",
      estimates: options.estimates ? [...options.estimates] : [],
      dailyGoalMinutes:
        options.dailyGoalMinutes ?? DEFAULT_DAILY_GOAL_MINUTES,
    };
  }

  get(): LearnerSnapshot {
    return {
      ...this.snapshot,
      estimates: this.snapshot.estimates.map((e) => ({ ...e })),
    };
  }

  setInstrument(instrument: Instrument): void {
    this.snapshot = { ...this.snapshot, instrument };
  }

  /** Remember drill → skill mapping for later applyAttempts. */
  registerDrills(drills: readonly DrillSpec[]): void {
    for (const drill of drills) {
      this.skillIdsByDrill.set(drill.drillId, [...drill.skillIds]);
    }
  }

  applyAttempts(attempts: Attempt[]): LearnerSnapshot {
    if (attempts.length === 0) {
      return this.get();
    }

    const nextEstimates = applyAttemptsToEstimates(
      this.snapshot.estimates,
      attempts,
      this.skillIdsByDrill,
    );

    this.snapshot = {
      ...this.snapshot,
      estimates: nextEstimates,
    };

    return this.get();
  }
}
