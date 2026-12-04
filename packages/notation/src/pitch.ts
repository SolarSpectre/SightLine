/**
 * Pitch helpers for staff placement.
 * Staff step 0 = bottom staff line. Each integer is one diatonic step (line↔space).
 */

/** MIDI pitch → natural diatonic degree counting from C-1 (MIDI 0) as degree 0. */
const PC_TO_DEGREE = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6] as const;

/** Treble bottom line = E4 (MIDI 64). Bass bottom line = G2 (MIDI 43). */
const CLEF_BOTTOM_MIDI: Record<"treble" | "bass", number> = {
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
export function midiToStaffStep(
  midi: number,
  clef: "treble" | "bass",
): number {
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

/** Human-readable pitch class name ignoring enharmonics (sharp preference). */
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
