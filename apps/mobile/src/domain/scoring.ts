import type { AnswerModel, Attempt, InputSample } from "./types";

export type ScoreOutcome = Attempt["result"];

/**
 * Compare a pitch sequence answer to expected pitches.
 * Exact match → hit; overlapping non-empty subset → partial; else miss.
 */
export function scorePitchSequence(
  expected: number[],
  actual: number[],
): ScoreOutcome {
  if (expected.length === 0) {
    return actual.length === 0 ? "hit" : "miss";
  }
  if (actual.length === 0) {
    return "miss";
  }
  if (
    expected.length === actual.length &&
    expected.every((p, i) => p === actual[i])
  ) {
    return "hit";
  }

  const expectedSet = new Set(expected);
  const overlap = actual.filter((p) => expectedSet.has(p)).length;
  if (overlap > 0) {
    return "partial";
  }
  return "miss";
}

/** Interval: exact semitone match is a hit; otherwise miss. */
export function scoreInterval(
  expectedSemitones: number,
  actualSemitones: number,
): ScoreOutcome {
  return expectedSemitones === actualSemitones ? "hit" : "miss";
}

/**
 * Rhythm: compare duration sequences with a small absolute tolerance per beat.
 */
export function scoreRhythm(
  expected: number[],
  actual: number[],
  toleranceBeats = 0.05,
): ScoreOutcome {
  if (expected.length !== actual.length) {
    if (actual.length === 0) {
      return "miss";
    }
    const min = Math.min(expected.length, actual.length);
    let matches = 0;
    for (let i = 0; i < min; i += 1) {
      if (Math.abs(expected[i]! - actual[i]!) <= toleranceBeats) {
        matches += 1;
      }
    }
    return matches > 0 ? "partial" : "miss";
  }

  const allMatch = expected.every(
    (beat, i) => Math.abs(beat - actual[i]!) <= toleranceBeats,
  );
  return allMatch ? "hit" : "miss";
}

/** Manual / self-grade path used for voice MVP. */
export function scoreSelfGrade(
  choice: "hit" | "miss" | "partial",
): ScoreOutcome {
  return choice;
}

/**
 * Score an input sample against an answer model.
 * Returns null when the sample kind cannot be evaluated for that model
 * (caller should fall back to self-grade).
 */
export function scoreAnswer(
  expected: AnswerModel,
  sample: InputSample,
): ScoreOutcome | null {
  // Self-grade / manual path (voice MVP default).
  if (sample.kind === "manual") {
    return scoreSelfGrade(sample.choice);
  }
  if (expected.kind === "self_grade") {
    return null;
  }

  if (expected.kind === "pitch_sequence" && sample.kind === "midi") {
    return scorePitchSequence(
      expected.pitchesMidi,
      sample.notes.map((n) => n.pitchMidi),
    );
  }

  if (expected.kind === "interval" && sample.kind === "midi") {
    if (sample.notes.length < 2) {
      return "miss";
    }
    const a = sample.notes[0]!.pitchMidi;
    const b = sample.notes[1]!.pitchMidi;
    return scoreInterval(expected.semitones, Math.abs(b - a));
  }

  return null;
}
