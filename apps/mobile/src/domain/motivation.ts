import {
  DEFAULT_DAILY_GOAL_MINUTES,
  type Attempt,
  type MotivationState,
  type PracticeEvent,
} from "./types";

/** Share of a song one all-hit session earns, so four clean sessions finish it. */
export const SONG_PROGRESS_PER_SESSION = 0.25;

const RESULT_CREDIT: Record<Attempt["result"], number> = {
  hit: 1,
  partial: 0.5,
  miss: 0,
};

/**
 * Song progress a song_linked session earns.
 * Credit is accuracy over the **planned** drill count, so one hit then Exit
 * cannot equal a full all-hit session or beat finishing with a miss.
 */
export function songProgressDelta(
  attempts: readonly Pick<Attempt, "result">[],
  plannedCount: number,
): number {
  if (attempts.length === 0 || plannedCount <= 0) {
    return 0;
  }
  const credit = attempts.reduce((sum, a) => sum + RESULT_CREDIT[a.result], 0);
  return SONG_PROGRESS_PER_SESSION * (credit / plannedCount);
}

/**
 * Ratios within this of 1 count as finished. Six sessions of `0.25 * (2/3)`
 * sum to `0.999…` under IEEE float; without the snap they never finish.
 */
export const COMPLETION_EPSILON = 1e-9;

/** Clamp song completion ratio into [0, 1], snapping float residue to exact 1. */
export function clampRatio(value: number): number {
  if (Number.isNaN(value)) {
    return 0;
  }
  if (value <= 0) {
    return 0;
  }
  if (value >= 1 - COMPLETION_EPSILON) {
    return 1;
  }
  return value;
}

/**
 * Pure MotivationLedger reducer: sole writer of goals / streaks / song ratios.
 * Callers pass today's date string (YYYY-MM-DD) so timezone stays outside domain.
 */
export function applyPracticeEvent(
  state: MotivationState,
  event: PracticeEvent,
  today: string,
): MotivationState {
  switch (event.type) {
    case "session_started":
    case "attempt_recorded":
      return state;

    case "session_completed": {
      const sameDay = state.daily.date === today;
      const completedMinutes = sameDay
        ? state.daily.completedMinutes + event.minutes
        : event.minutes;
      const goalMinutes = sameDay
        ? state.daily.goalMinutes
        : state.daily.goalMinutes || DEFAULT_DAILY_GOAL_MINUTES;
      const met = completedMinutes >= goalMinutes;

      let streak = state.streak;
      if (met && state.streak.lastMetDate !== today) {
        const nextCurrent = consecutiveDay(state.streak.lastMetDate, today)
          ? state.streak.current + 1
          : 1;
        streak = {
          current: nextCurrent,
          best: Math.max(state.streak.best, nextCurrent),
          lastMetDate: today,
        };
      }

      return {
        ...state,
        daily: {
          date: today,
          goalMinutes,
          completedMinutes,
          met,
        },
        streak,
      };
    }

    case "song_progressed": {
      const prev = state.songCompletion[event.songTargetId] ?? 0;
      const next = clampRatio(prev + event.delta);
      return {
        ...state,
        songCompletion: {
          ...state.songCompletion,
          [event.songTargetId]: next,
        },
      };
    }
  }
}

export function initialMotivationState(
  today: string,
  goalMinutes: number = DEFAULT_DAILY_GOAL_MINUTES,
): MotivationState {
  return {
    daily: {
      date: today,
      goalMinutes,
      completedMinutes: 0,
      met: false,
    },
    streak: {
      current: 0,
      best: 0,
      lastMetDate: null,
    },
    songCompletion: {},
  };
}

/** True when `previous` is the calendar day immediately before `today`. */
export function consecutiveDay(
  previous: string | null,
  today: string,
): boolean {
  if (!previous) {
    return false;
  }
  const prev = parseYmd(previous);
  const curr = parseYmd(today);
  if (!prev || !curr) {
    return false;
  }
  const prevUtc = Date.UTC(prev.y, prev.m - 1, prev.d);
  const currUtc = Date.UTC(curr.y, curr.m - 1, curr.d);
  return currUtc - prevUtc === 24 * 60 * 60 * 1000;
}

function parseYmd(
  value: string,
): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return null;
  }
  return {
    y: Number(match[1]),
    m: Number(match[2]),
    d: Number(match[3]),
  };
}
