import type {
  Attempt,
  Instrument,
  PracticeSession,
} from "../domain";

/** Single owner of which screen the learner sees. */
export type AppPhase =
  | { kind: "onboarding" }
  | { kind: "home"; instrument: Instrument }
  | { kind: "songs"; instrument: Instrument }
  | {
      kind: "practice";
      instrument: Instrument;
      session: PracticeSession;
      /**
       * Result for the drill that was just answered.
       * `drillIndex` is the answered drill; session.index may already point ahead.
       */
      feedback?: { result: Attempt["result"]; drillIndex: number };
    }
  | {
      kind: "summary";
      instrument: Instrument;
      session: PracticeSession;
      minutes: number;
    };

export function initialPhase(): AppPhase {
  return { kind: "onboarding" };
}
