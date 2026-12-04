import type {
  Attempt,
  Instrument,
  PracticeSession,
} from "../domain";

/** Single owner of which screen the learner sees. */
export type AppPhase =
  | { kind: "onboarding" }
  | { kind: "home"; instrument: Instrument }
  | {
      kind: "practice";
      instrument: Instrument;
      session: PracticeSession;
      feedback?: Attempt["result"];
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
