import {
  applyPracticeEvent,
  consecutiveDay,
  initialMotivationState,
  type DailyGoalState,
  type MotivationState,
  type PracticeEvent,
  type StreakState,
} from "../domain";
import type { MotivationLedger } from "../ports";

export type InMemoryMotivationLedgerOptions = {
  /** YYYY-MM-DD; defaults to local today. */
  today?: string;
  goalMinutes?: number;
  now?: () => Date;
  /** Hydrate from SyncStore; day roll still applies on first read. */
  initialState?: MotivationState;
};

/**
 * In-memory MotivationLedger — sole writer of goals/streaks/song ratios.
 * Snapshots may be persisted by the DI root via SyncStore.
 */
export class InMemoryMotivationLedger implements MotivationLedger {
  private state: MotivationState;
  private readonly now: () => Date;
  /** When set, calendar day is fixed (tests); otherwise derived from `now`. */
  private readonly pinnedToday: string | null;

  constructor(options: InMemoryMotivationLedgerOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.pinnedToday = options.today ?? null;
    const today = this.calendarDay();
    this.state = options.initialState
      ? {
          daily: { ...options.initialState.daily },
          streak: { ...options.initialState.streak },
          songCompletion: { ...options.initialState.songCompletion },
        }
      : initialMotivationState(today, options.goalMinutes);
  }

  apply(event: PracticeEvent): MotivationState {
    // Roll first so apply() never returns yesterday's daily on a new day.
    this.rollDayIfNeeded();
    const today = this.calendarDay();
    this.state = applyPracticeEvent(this.state, event, today);
    return this.snapshot();
  }

  today(): DailyGoalState {
    this.rollDayIfNeeded();
    return { ...this.state.daily };
  }

  streak(): StreakState {
    this.rollDayIfNeeded();
    return { ...this.state.streak };
  }

  songProgress(songTargetId: string): number {
    return this.state.songCompletion[songTargetId] ?? 0;
  }

  /** Test / DI helper. */
  getState(): MotivationState {
    return this.snapshot();
  }

  /** Replace in-memory state (e.g. rehydrate peer-tab disk before apply). */
  replaceState(state: MotivationState): void {
    this.state = {
      daily: { ...state.daily },
      streak: { ...state.streak },
      songCompletion: { ...state.songCompletion },
    };
  }

  private calendarDay(): string {
    return this.pinnedToday ?? localYmd(this.now());
  }

  private rollDayIfNeeded(): void {
    const today = this.calendarDay();
    if (this.state.daily.date === today) {
      return;
    }
    // Break the streak when the learner skipped at least one calendar day.
    let streak = this.state.streak;
    if (
      streak.lastMetDate != null &&
      streak.lastMetDate !== today &&
      !consecutiveDay(streak.lastMetDate, today)
    ) {
      streak = {
        ...streak,
        current: 0,
      };
    }
    this.state = {
      ...this.state,
      daily: {
        date: today,
        goalMinutes: this.state.daily.goalMinutes,
        completedMinutes: 0,
        met: false,
      },
      streak,
    };
  }

  private snapshot(): MotivationState {
    return {
      daily: { ...this.state.daily },
      streak: { ...this.state.streak },
      songCompletion: { ...this.state.songCompletion },
    };
  }
}

function localYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
