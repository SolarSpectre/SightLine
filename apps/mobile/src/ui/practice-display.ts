import type { Attempt, PracticeSession } from "../domain";

/**
 * Which planned drill to show. During feedback, keep the answered drill on
 * screen even though session.index already advanced.
 */
export function practiceDisplayIndex(
  session: PracticeSession,
  feedback?: { result: Attempt["result"]; drillIndex: number },
): number {
  if (feedback) {
    return feedback.drillIndex;
  }
  return session.index;
}
