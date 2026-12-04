import type { DailyGoalState } from "../domain";

/**
 * Minutes to show on the summary screen after endSession.
 * Never negative when the calendar day rolls between before/after reads.
 */
export function sessionMinutesCredited(
  before: DailyGoalState,
  after: DailyGoalState,
): number {
  if (after.date === before.date) {
    return Math.max(0, after.completedMinutes - before.completedMinutes);
  }
  return Math.max(0, after.completedMinutes);
}
