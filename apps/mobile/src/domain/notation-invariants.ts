import type { AnswerModel, NotationSnippet } from "./types";

/** Bar length in quarter-note beats for a time signature. */
export function barLengthBeats(timeSignature: {
  numerator: number;
  denominator: number;
}): number {
  if (timeSignature.denominator <= 0) {
    throw new Error("time signature denominator must be positive");
  }
  return timeSignature.numerator * (4 / timeSignature.denominator);
}

/** End beat of the last event (start + duration). */
export function notationSpanBeats(notation: NotationSnippet): number {
  if (notation.events.length === 0) {
    return 0;
  }
  return Math.max(
    ...notation.events.map((e) => e.startBeat + e.durationBeats),
  );
}

/**
 * True when the snippet spans an integer number of full bars
 * matching its time signature (no overhang, no short final bar).
 */
export function notationFillsBars(notation: NotationSnippet): boolean {
  const bar = barLengthBeats(notation.timeSignature);
  if (bar <= 0) {
    return false;
  }
  const span = notationSpanBeats(notation);
  if (span <= 0) {
    return false;
  }
  const bars = span / bar;
  return Number.isFinite(bars) && Math.abs(bars - Math.round(bars)) < 1e-9;
}

/** Non-rest pitches in written order. */
export function staffPitchesMidi(notation: NotationSnippet): number[] {
  return notation.events
    .filter((e) => e.pitchMidi != null)
    .map((e) => e.pitchMidi!);
}

/**
 * For pitch-sequence drills, expected pitches must equal written non-rest staff pitches.
 */
export function expectedMatchesStaff(
  expected: AnswerModel,
  notation: NotationSnippet,
): boolean {
  if (expected.kind !== "pitch_sequence") {
    return true;
  }
  const staff = staffPitchesMidi(notation);
  return (
    expected.pitchesMidi.length === staff.length &&
    expected.pitchesMidi.every((p, i) => p === staff[i])
  );
}
