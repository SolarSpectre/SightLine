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

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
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

function isISODateTime(value: unknown): value is ISODateTime {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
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
        isFiniteNumber(note.atMs),
    ),
  pitch: (raw) =>
    isArrayOf(raw.hz, isFiniteNumber) && isFiniteNumber(raw.sampleRateHz),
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
    isString(raw.drillId) &&
    isISODateTime(raw.at) &&
    hasOwnKey(ATTEMPT_RESULTS, raw.result) &&
    isOptional(raw.latencyMs, isFiniteNumber) &&
    isOptional(raw.raw, isInputSample)
  );
}

const PRACTICE_EVENT_CHECKS: {
  readonly [K in PracticeEvent["type"]]: (raw: Raw) => boolean;
} = {
  session_started: (raw) =>
    isString(raw.sessionId) &&
    isISODateTime(raw.at) &&
    isOptional(raw.songTargetId, isString),
  attempt_recorded: (raw) => isString(raw.sessionId) && isAttempt(raw.attempt),
  session_completed: (raw) =>
    isString(raw.sessionId) &&
    isISODateTime(raw.at) &&
    isFiniteNumber(raw.minutes) &&
    raw.minutes >= 0,
  song_progressed: (raw) =>
    isString(raw.songTargetId) &&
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
    isString(raw.skillId) &&
    isFiniteNumber(raw.elo) &&
    isFiniteNumber(raw.samples) &&
    isISODateTime(raw.updatedAt)
  );
}

function isLearnerSnapshot(raw: unknown): raw is LearnerSnapshot {
  return (
    isRecord(raw) &&
    isString(raw.userId) &&
    hasOwnKey(INSTRUMENTS, raw.instrument) &&
    isArrayOf(raw.estimates, isSkillEstimate) &&
    isFiniteNumber(raw.dailyGoalMinutes) &&
    raw.dailyGoalMinutes > 0
  );
}

function isMotivationState(raw: unknown): raw is MotivationState {
  if (!isRecord(raw)) {
    return false;
  }
  const { daily, streak, songCompletion } = raw;
  return (
    isRecord(daily) &&
    isString(daily.date) &&
    isFiniteNumber(daily.goalMinutes) &&
    isFiniteNumber(daily.completedMinutes) &&
    typeof daily.met === "boolean" &&
    isRecord(streak) &&
    isFiniteNumber(streak.current) &&
    isFiniteNumber(streak.best) &&
    (streak.lastMetDate === null || isString(streak.lastMetDate)) &&
    isRecord(songCompletion) &&
    Object.values(songCompletion).every(isFiniteNumber)
  );
}

function isSongTarget(raw: unknown): raw is SongTarget {
  return (
    isRecord(raw) &&
    isString(raw.spotifyTrackId) &&
    isString(raw.title) &&
    isArrayOf(raw.artists, isString) &&
    isOptional(raw.imageUrl, isString) &&
    isFiniteNumber(raw.durationMs) &&
    hasOwnKey(SONG_SOURCES, raw.source) &&
    isOptional(raw.playlistId, isString) &&
    hasOwnKey(PRACTICE_STATUSES, raw.practiceStatus) &&
    isFiniteNumber(raw.completionRatio)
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

/** True when `raw` matches the declared shape for a known SyncCacheKey. */
export function matchesCacheSchema(key: string, raw: unknown): boolean {
  return !hasOwnKey(CACHE_GUARDS, key) || CACHE_GUARDS[key](raw);
}
