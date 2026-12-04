import type {
  Instrument,
  PracticeMode,
  PracticeSession,
  Attempt,
} from "../domain";

/** Session ownership — sole writer of in-flight attempts. */
export interface PracticeEngine {
  startSession(input: {
    instrument: Instrument;
    mode: PracticeMode;
    songTargetId?: string;
    minutes?: number;
  }): Promise<PracticeSession>;
  current(): PracticeSession | null;
  submitAttempt(result: Omit<Attempt, "at">): Promise<PracticeSession>;
  endSession(): Promise<PracticeSession>;
}
