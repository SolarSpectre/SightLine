import type { Attempt, Instrument, LearnerSnapshot } from "../domain";

/** Sole writer of skill estimates. */
export interface LearnerProfile {
  get(): LearnerSnapshot;
  applyAttempts(attempts: Attempt[]): LearnerSnapshot;
  setInstrument(instrument: Instrument): void;
}
