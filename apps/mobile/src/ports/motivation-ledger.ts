import type {
  DailyGoalState,
  MotivationState,
  PracticeEvent,
  StreakState,
} from "../domain";

/** Sole owner of goals, streaks, and song completion ratios. */
export interface MotivationLedger {
  apply(event: PracticeEvent): MotivationState;
  today(): DailyGoalState;
  streak(): StreakState;
  songProgress(songTargetId: string): number;
}
