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

/**
 * Human display for fractional practice minutes (goal remaining or credited).
 * Avoids dumping raw floats like 14.883966666666666 into the UI.
 */
export function formatPracticeMinutes(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) {
    return "0 min";
  }
  if (minutes < 1) {
    const seconds = Math.max(1, Math.round(minutes * 60));
    return `${seconds}s`;
  }
  const rounded = Math.round(minutes * 10) / 10;
  const text = Number.isInteger(rounded)
    ? String(rounded)
    : rounded.toFixed(1);
  return `${text} min`;
}

/** Whole/tenth minutes left for the Home goal dial (number only). */
export function formatMinutesLeft(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) {
    return "0";
  }
  if (minutes < 1) {
    return (Math.round(minutes * 10) / 10).toFixed(1);
  }
  const rounded = Math.round(minutes * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}
