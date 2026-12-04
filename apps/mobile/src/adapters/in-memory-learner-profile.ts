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
  /** Hydrate from SyncStore. */
  snapshot?: LearnerSnapshot;
};

/**
 * Device-local in-memory LearnerProfile.
 * Sole writer of skill estimates. Uses registered drill targetElo as opponentElo.
 */
export class InMemoryLearnerProfile implements LearnerProfile {
  private snapshot: LearnerSnapshot;
  private readonly skillIdsByDrill = new Map<string, readonly SkillId[]>();
  private readonly targetEloByDrill = new Map<string, number>();

  constructor(options: InMemoryLearnerProfileOptions = {}) {
    if (options.snapshot) {
      this.snapshot = {
        ...options.snapshot,
        estimates: options.snapshot.estimates.map((e) => ({ ...e })),
      };
    } else {
      this.snapshot = {
        userId: asUserId(options.userId ?? "local-user"),
        instrument: options.instrument ?? "piano",
        estimates: options.estimates
          ? options.estimates.map((e) => ({ ...e }))
          : [],
        dailyGoalMinutes:
          options.dailyGoalMinutes ?? DEFAULT_DAILY_GOAL_MINUTES,
      };
    }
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

  /** Replace snapshot (e.g. after merging peer-tab disk state). */
  replaceSnapshot(snapshot: LearnerSnapshot): void {
    this.snapshot = {
      ...snapshot,
      estimates: snapshot.estimates.map((estimate) => ({ ...estimate })),
    };
  }

  registerDrills(drills: readonly DrillSpec[]): void {
    for (const drill of drills) {
      this.skillIdsByDrill.set(drill.drillId, [...drill.skillIds]);
      this.targetEloByDrill.set(drill.drillId, drill.targetElo);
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
      { opponentEloByDrill: this.targetEloByDrill },
    );

    this.snapshot = {
      ...this.snapshot,
      estimates: nextEstimates,
    };

    return this.get();
  }
}
