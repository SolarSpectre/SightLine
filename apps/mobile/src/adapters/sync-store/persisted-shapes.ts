import type {
  Attempt,
  ISODateTime,
  InputSample,
  Instrument,
  LearnerSnapshot,
  MotivationState,
  PracticeEvent,
  SkillEstimate,
  SongTarget,
} from "../../domain";
import type { ContentPack } from "../in-memory-content-catalog";
import { loadContentPackV1 } from "../load-content-pack";

/** The cache keys this app writes, with the shape stored under each. */
export type SyncCacheSchema = {
  contentPack: ContentPack;
  contentVersion: string;
  learnerProfile: LearnerSnapshot;
  motivation: MotivationState;
  songTargets: SongTarget[];
};

export type SyncCacheKey = keyof SyncCacheSchema;

type Raw = Record<string, unknown>;

function isRecord(value: unknown): value is Raw {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonNegativeNumber(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0;
}

function isPositiveNumber(value: unknown): value is number {
  return isFiniteNumber(value) && value > 0;
}

function isUnitInterval(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0 && value <= 1;
}

function isOptional<T>(
  value: unknown,
  guard: (value: unknown) => value is T,
): value is T | undefined {
  return value === undefined || guard(value);
}

function isArrayOf<T>(
  value: unknown,
  guard: (item: unknown) => item is T,
): value is T[] {
  return Array.isArray(value) && value.every(guard);
}

function hasOwnKey<T extends object>(
  table: T,
  key: unknown,
): key is keyof T & string {
  return (
    typeof key === "string" && Object.prototype.hasOwnProperty.call(table, key)
  );
}

const ISO_DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidYmd(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/** Strict ISO-8601 datetime (matches `Date.prototype.toISOString` forms). */
export function isISODateTime(value: unknown): value is ISODateTime {
  if (typeof value !== "string") {
    return false;
  }
  const match = ISO_DATE_TIME.exec(value);
  if (!match) {
    return false;
  }
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const hh = Number(match[4]);
  const mm = Number(match[5]);
  const ss = Number(match[6]);
  if (!isValidYmd(y, m, d) || hh > 23 || mm > 59 || ss > 59) {
    return false;
  }
  return !Number.isNaN(Date.parse(value));
}

/** Calendar day as YYYY-MM-DD. */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  const match = CALENDAR_DATE.exec(value);
  if (!match) {
    return false;
  }
  return isValidYmd(Number(match[1]), Number(match[2]), Number(match[3]));
}

const INSTRUMENTS: Record<Instrument, true> = { piano: true, voice: true };

const ATTEMPT_RESULTS: Record<Attempt["result"], true> = {
  hit: true,
  miss: true,
  partial: true,
};

const SONG_SOURCES: Record<SongTarget["source"], true> = {
  liked: true,
  playlist: true,
};

const PRACTICE_STATUSES: Record<SongTarget["practiceStatus"], true> = {
  queued: true,
  active: true,
  finished: true,
};

const INPUT_SAMPLE_CHECKS: {
  readonly [K in InputSample["kind"]]: (raw: Raw) => boolean;
} = {
  midi: (raw) =>
    Array.isArray(raw.notes) &&
    raw.notes.every(
      (note) =>
        isRecord(note) &&
        isFiniteNumber(note.pitchMidi) &&
        isNonNegativeNumber(note.atMs),
    ),
  pitch: (raw) =>
    isArrayOf(raw.hz, isFiniteNumber) &&
    isPositiveNumber(raw.sampleRateHz),
  manual: (raw) => hasOwnKey(ATTEMPT_RESULTS, raw.choice),
};

function isInputSample(raw: unknown): raw is InputSample {
  return (
    isRecord(raw) &&
    hasOwnKey(INPUT_SAMPLE_CHECKS, raw.kind) &&
    INPUT_SAMPLE_CHECKS[raw.kind](raw)
  );
}

function isAttempt(raw: unknown): raw is Attempt {
  return (
    isRecord(raw) &&
    isNonEmptyString(raw.drillId) &&
    isISODateTime(raw.at) &&
    hasOwnKey(ATTEMPT_RESULTS, raw.result) &&
    isOptional(raw.latencyMs, isNonNegativeNumber) &&
    isOptional(raw.raw, isInputSample)
  );
}

const PRACTICE_EVENT_CHECKS: {
  readonly [K in PracticeEvent["type"]]: (raw: Raw) => boolean;
} = {
  session_started: (raw) =>
    isNonEmptyString(raw.sessionId) &&
    isISODateTime(raw.at) &&
    isOptional(raw.songTargetId, isNonEmptyString),
  attempt_recorded: (raw) =>
    isNonEmptyString(raw.sessionId) && isAttempt(raw.attempt),
  session_completed: (raw) =>
    isNonEmptyString(raw.sessionId) &&
    isISODateTime(raw.at) &&
    isNonNegativeNumber(raw.minutes),
  song_progressed: (raw) =>
    isNonEmptyString(raw.songTargetId) &&
    isFiniteNumber(raw.delta) &&
    isISODateTime(raw.at),
};

export function isPracticeEvent(raw: unknown): raw is PracticeEvent {
  return (
    isRecord(raw) &&
    hasOwnKey(PRACTICE_EVENT_CHECKS, raw.type) &&
    PRACTICE_EVENT_CHECKS[raw.type](raw)
  );
}

function isSkillEstimate(raw: unknown): raw is SkillEstimate {
  return (
    isRecord(raw) &&
    isNonEmptyString(raw.skillId) &&
    isFiniteNumber(raw.elo) &&
    isNonNegativeNumber(raw.samples) &&
    isISODateTime(raw.updatedAt)
  );
}

function isLearnerSnapshot(raw: unknown): raw is LearnerSnapshot {
  return (
    isRecord(raw) &&
    isNonEmptyString(raw.userId) &&
    hasOwnKey(INSTRUMENTS, raw.instrument) &&
    isArrayOf(raw.estimates, isSkillEstimate) &&
    isPositiveNumber(raw.dailyGoalMinutes)
  );
}

function isMotivationState(raw: unknown): raw is MotivationState {
  if (!isRecord(raw)) {
    return false;
  }
  const { daily, streak, songCompletion } = raw;
  return (
    isRecord(daily) &&
    isCalendarDate(daily.date) &&
    isPositiveNumber(daily.goalMinutes) &&
    isNonNegativeNumber(daily.completedMinutes) &&
    typeof daily.met === "boolean" &&
    isRecord(streak) &&
    isNonNegativeNumber(streak.current) &&
    isNonNegativeNumber(streak.best) &&
    (streak.lastMetDate === null || isCalendarDate(streak.lastMetDate)) &&
    isRecord(songCompletion) &&
    Object.values(songCompletion).every(isUnitInterval)
  );
}

function isSongKey(
  raw: unknown,
): raw is { pitchClass: number; mode: "major" | "minor" } {
  return (
    isRecord(raw) &&
    isFiniteNumber(raw.pitchClass) &&
    Number.isInteger(raw.pitchClass) &&
    raw.pitchClass >= 0 &&
    raw.pitchClass <= 11 &&
    (raw.mode === "major" || raw.mode === "minor")
  );
}

function isSongTarget(raw: unknown): raw is SongTarget {
  return (
    isRecord(raw) &&
    isNonEmptyString(raw.spotifyTrackId) &&
    isNonEmptyString(raw.title) &&
    isArrayOf(raw.artists, isString) &&
    isOptional(raw.imageUrl, isString) &&
    isOptional(raw.uri, isString) &&
    isOptional(raw.key, isSongKey) &&
    isOptional(raw.tempoBpm, isPositiveNumber) &&
    isNonNegativeNumber(raw.durationMs) &&
    hasOwnKey(SONG_SOURCES, raw.source) &&
    isOptional(raw.playlistId, isNonEmptyString) &&
    isOptional(raw.updatedAt, isISODateTime) &&
    hasOwnKey(PRACTICE_STATUSES, raw.practiceStatus) &&
    isUnitInterval(raw.completionRatio)
  );
}

function isContentPack(raw: unknown): raw is ContentPack {
  try {
    loadContentPackV1(raw);
    return true;
  } catch {
    return false;
  }
}

const CACHE_GUARDS: {
  readonly [K in SyncCacheKey]: (raw: unknown) => raw is SyncCacheSchema[K];
} = {
  contentPack: isContentPack,
  contentVersion: (raw): raw is string => isString(raw) && raw.length > 0,
  learnerProfile: isLearnerSnapshot,
  motivation: isMotivationState,
  songTargets: (raw): raw is SongTarget[] => isArrayOf(raw, isSongTarget),
};

export function isKnownCacheKey(key: string): key is SyncCacheKey {
  return hasOwnKey(CACHE_GUARDS, key);
}

/** True when `raw` matches the declared shape for a known SyncCacheKey. */
export function matchesCacheSchema(key: string, raw: unknown): boolean {
  return !hasOwnKey(CACHE_GUARDS, key) || CACHE_GUARDS[key](raw);
}
