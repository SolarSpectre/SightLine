import type {
  AnswerModel,
  Attempt,
  DrillSpec,
  InputSample,
  NotationSnippet,
  PracticeEvent,
  PracticeSession,
} from "./types";

/** Deep-clone an answer model so nested pitch/rhythm arrays are not shared. */
export function cloneAnswerModel(expected: AnswerModel): AnswerModel {
  switch (expected.kind) {
    case "pitch_sequence":
      return {
        kind: "pitch_sequence",
        pitchesMidi: [...expected.pitchesMidi],
      };
    case "interval":
      return { kind: "interval", semitones: expected.semitones };
    case "rhythm":
      return {
        kind: "rhythm",
        durationsBeats: [...expected.durationsBeats],
      };
    case "self_grade":
      return { kind: "self_grade" };
  }
}

export function cloneNotation(notation: NotationSnippet): NotationSnippet {
  return {
    clef: notation.clef,
    keySignature: notation.keySignature,
    timeSignature: { ...notation.timeSignature },
    tempoBpm: notation.tempoBpm,
    events: notation.events.map((e) => ({ ...e })),
  };
}

export function cloneDrillSpec(drill: DrillSpec): DrillSpec {
  return {
    drillId: drill.drillId,
    skillIds: [...drill.skillIds],
    instrument: drill.instrument,
    targetElo: drill.targetElo,
    kind: drill.kind,
    prompt: drill.prompt,
    notation: cloneNotation(drill.notation),
    expected: cloneAnswerModel(drill.expected),
  };
}

export function cloneInputSample(raw: InputSample): InputSample {
  switch (raw.kind) {
    case "midi":
      return {
        kind: "midi",
        notes: raw.notes.map((n) => ({ ...n })),
      };
    case "pitch":
      return {
        kind: "pitch",
        hz: [...raw.hz],
        sampleRateHz: raw.sampleRateHz,
      };
    case "manual":
      return { kind: "manual", choice: raw.choice };
  }
}

export function cloneAttempt(attempt: Attempt): Attempt {
  return {
    drillId: attempt.drillId,
    at: attempt.at,
    result: attempt.result,
    latencyMs: attempt.latencyMs,
    raw: attempt.raw ? cloneInputSample(attempt.raw) : undefined,
  };
}

export function cloneSession(session: PracticeSession): PracticeSession {
  return {
    sessionId: session.sessionId,
    startedAt: session.startedAt,
    instrument: session.instrument,
    songTargetId: session.songTargetId,
    planned: session.planned.map(cloneDrillSpec),
    index: session.index,
    attempts: session.attempts.map(cloneAttempt),
  };
}

export function clonePracticeEvent(event: PracticeEvent): PracticeEvent {
  switch (event.type) {
    case "session_started":
      return {
        type: "session_started",
        sessionId: event.sessionId,
        at: event.at,
        songTargetId: event.songTargetId,
      };
    case "attempt_recorded":
      return {
        type: "attempt_recorded",
        sessionId: event.sessionId,
        attempt: cloneAttempt(event.attempt),
      };
    case "session_completed":
      return {
        type: "session_completed",
        sessionId: event.sessionId,
        at: event.at,
        minutes: event.minutes,
      };
    case "song_progressed":
      return {
        type: "song_progressed",
        songTargetId: event.songTargetId,
        delta: event.delta,
        at: event.at,
      };
  }
}

/** Recursively freeze a value so callers cannot mutate shared pack/session data. */
export function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Object.isFrozen(value)) {
    return value;
  }
  for (const child of Object.values(value as object)) {
    deepFreeze(child);
  }
  return Object.freeze(value);
}
