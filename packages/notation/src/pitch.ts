/**
 * Pitch helpers for staff placement and accidental spelling.
 * Staff step 0 = bottom staff line. Each integer is one diatonic step (line↔space).
 */

import type { AccidentalKind, Clef } from "./types";

/** MIDI pitch → natural diatonic degree counting from C-1 (MIDI 0) as degree 0. */
const PC_TO_DEGREE = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6] as const;

/** Pitch classes that are "black key" sharps of the natural below. */
const SHARP_PCS = new Set([1, 3, 6, 8, 10]);

/** Order of sharps / flats in a key signature (staff steps relative to treble bottom). */
const SHARP_STEPS_TREBLE = [8, 5, 9, 6, 3, 7, 4]; // F C G D A E B (lines/spaces)
const FLAT_STEPS_TREBLE = [4, 7, 3, 6, 2, 5, 1]; // B E A D G C F
const SHARP_STEPS_BASS = [6, 3, 7, 4, 1, 5, 2];
const FLAT_STEPS_BASS = [2, 5, 1, 4, 0, 3, -1];

/** Pitch classes covered by N sharps / flats in the key signature. */
const SHARP_KEY_PCS = [6, 1, 8, 3, 10, 5, 0]; // F# C# G# D# A# E# B#
const FLAT_KEY_PCS = [10, 3, 8, 1, 6, 11, 4]; // Bb Eb Ab Db Gb Cb Fb

/** Treble bottom line = E4 (MIDI 64). Bass bottom line = G2 (MIDI 43). */
const CLEF_BOTTOM_MIDI: Record<Clef, number> = {
  treble: 64,
  bass: 43,
};

export function midiToDiatonicDegree(midi: number): number {
  if (!Number.isFinite(midi)) {
    throw new Error("midi must be finite");
  }
  const rounded = Math.round(midi);
  const octave = Math.floor(rounded / 12);
  const pc = ((rounded % 12) + 12) % 12;
  return octave * 7 + PC_TO_DEGREE[pc]!;
}

/** Diatonic staff step relative to the clef's bottom line (0). */
export function midiToStaffStep(midi: number, clef: Clef): number {
  const bottom = CLEF_BOTTOM_MIDI[clef];
  return midiToDiatonicDegree(midi) - midiToDiatonicDegree(bottom);
}

/**
 * Ledger line staff steps for a note outside the five-line staff.
 * Staff lines occupy steps 0, 2, 4, 6, 8. Ledgers continue on even steps.
 */
export function ledgerStepsFor(staffStep: number): number[] {
  const lines: number[] = [];
  if (staffStep < 0) {
    for (let s = -2; s >= staffStep; s -= 2) {
      lines.push(s);
    }
  } else if (staffStep > 8) {
    for (let s = 10; s <= staffStep; s += 2) {
      lines.push(s);
    }
  }
  return lines;
}

/** Human-readable pitch class name (sharp preference). */
export function midiToPitchName(midi: number): string {
  const names = [
    "C",
    "C♯",
    "D",
    "D♯",
    "E",
    "F",
    "F♯",
    "G",
    "G♯",
    "A",
    "A♯",
    "B",
  ] as const;
  const rounded = Math.round(midi);
  const pc = ((rounded % 12) + 12) % 12;
  const octave = Math.floor(rounded / 12) - 1;
  return `${names[pc]!}${octave}`;
}

export type SpelledPitch = {
  staffStep: number;
  accidental: AccidentalKind | null;
};

/**
 * Spell a MIDI pitch for a clef + keySignature.
 * Sharps/flats covered by the key signature omit a notehead accidental.
 * Chromatic pitches outside the key get an explicit accidental glyph.
 */
export function spellPitch(
  midi: number,
  clef: Clef,
  keySignature: number,
): SpelledPitch {
  const staffStep = midiToStaffStep(midi, clef);
  const pc = ((Math.round(midi) % 12) + 12) % 12;
  const covered = keySignaturePitchClasses(keySignature);

  if (!SHARP_PCS.has(pc)) {
    // Natural letter. If the key has this letter altered, write a natural.
    if (keySignature > 0) {
      // Sharp keys alter F C G D A E B — naturals of those PCs need natural signs.
      const sharpPcForLetter = letterNaturalNeedsCancel(pc, keySignature);
      if (sharpPcForLetter) {
        return { staffStep, accidental: "natural" };
      }
    }
    if (keySignature < 0) {
      const flatCancel = letterNaturalNeedsCancelFlat(pc, keySignature);
      if (flatCancel) {
        return { staffStep, accidental: "natural" };
      }
    }
    return { staffStep, accidental: null };
  }

  // Prefer sharp spelling for black keys.
  if (covered.has(pc)) {
    return { staffStep, accidental: null };
  }
  return { staffStep, accidental: "sharp" };
}

export function keySignatureMarks(
  keySignature: number,
  clef: Clef,
  startX: number,
  staffTop: number,
  lineSpacing: number,
  spacing = 10,
): { kind: "sharp" | "flat"; staffStep: number; x: number; y: number }[] {
  if (keySignature === 0) {
    return [];
  }
  const count = Math.min(7, Math.abs(keySignature));
  const steps =
    keySignature > 0
      ? clef === "treble"
        ? SHARP_STEPS_TREBLE
        : SHARP_STEPS_BASS
      : clef === "treble"
        ? FLAT_STEPS_TREBLE
        : FLAT_STEPS_BASS;
  const kind = keySignature > 0 ? "sharp" : "flat";
  const marks = [];
  for (let i = 0; i < count; i += 1) {
    const staffStep = steps[i]!;
    marks.push({
      kind: kind as "sharp" | "flat",
      staffStep,
      x: startX + i * spacing,
      y: staffStepToYLocal(staffStep, staffTop, lineSpacing),
    });
  }
  return marks;
}

export function keySignaturePitchClasses(keySignature: number): Set<number> {
  const set = new Set<number>();
  if (keySignature > 0) {
    const n = Math.min(7, keySignature);
    for (let i = 0; i < n; i += 1) {
      set.add(SHARP_KEY_PCS[i]!);
    }
  } else if (keySignature < 0) {
    const n = Math.min(7, -keySignature);
    for (let i = 0; i < n; i += 1) {
      set.add(FLAT_KEY_PCS[i]!);
    }
  }
  return set;
}

function letterNaturalNeedsCancel(pc: number, keySignature: number): boolean {
  // Natural of a letter that is sharp in the key (e.g. F natural in G major).
  const n = Math.min(7, keySignature);
  for (let i = 0; i < n; i += 1) {
    const sharpPc = SHARP_KEY_PCS[i]!;
    const naturalPc = (sharpPc + 11) % 12; // F# → F
    if (pc === naturalPc) {
      return true;
    }
  }
  return false;
}

function letterNaturalNeedsCancelFlat(
  pc: number,
  keySignature: number,
): boolean {
  const n = Math.min(7, -keySignature);
  for (let i = 0; i < n; i += 1) {
    const flatPc = FLAT_KEY_PCS[i]!;
    const naturalPc = (flatPc + 1) % 12; // Bb → B
    if (pc === naturalPc) {
      return true;
    }
  }
  return false;
}

function staffStepToYLocal(
  staffStep: number,
  staffTop: number,
  lineSpacing: number,
): number {
  return staffTop + (8 - staffStep) * (lineSpacing / 2);
}
