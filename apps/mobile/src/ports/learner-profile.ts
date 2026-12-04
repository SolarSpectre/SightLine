import type {
  Attempt,
  DrillSpec,
  Instrument,
  LearnerSnapshot,
} from "../domain";

/** Sole writer of skill estimates. */
export interface LearnerProfile {
  get(): LearnerSnapshot;
  applyAttempts(attempts: Attempt[]): LearnerSnapshot;
  setInstrument(instrument: Instrument): void;
  /**
   * Remember drill → skillIds + targetElo so later `applyAttempts`
   * can update the right skills against the drill's difficulty.
   */
  registerDrills(drills: readonly DrillSpec[]): void;
}
