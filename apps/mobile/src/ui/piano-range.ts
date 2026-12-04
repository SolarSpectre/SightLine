/**
 * Full chromatic octave (or more) covering a drill's pitches so Miss is reachable.
 * Never returns only the expected answer pitches.
 */
export function pianoKeyRangeForPitches(pitches: number[]): number[] {
  const fallback = [60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71];
  const clean = pitches.filter((p) => Number.isFinite(p));
  if (clean.length === 0) {
    return fallback;
  }
  const min = Math.min(...clean);
  const max = Math.max(...clean);
  // Anchor to the C at or below the lowest pitch.
  let low = Math.floor(min / 12) * 12;
  let high = low + 11;
  while (high < max) {
    high += 12;
  }
  // Always at least one full octave.
  if (high - low < 11) {
    high = low + 11;
  }
  const keys: number[] = [];
  for (let m = low; m <= high; m += 1) {
    keys.push(m);
  }
  return keys;
}

export function pianoKeyRangeForDrill(drill: {
  notation: { events: { pitchMidi?: number | null }[] };
  expected: { kind: string; pitchesMidi?: number[] };
}): number[] {
  const fromStaff = drill.notation.events
    .map((e) => e.pitchMidi)
    .filter((p): p is number => p != null);
  const fromExpected =
    drill.expected.kind === "pitch_sequence" && drill.expected.pitchesMidi
      ? drill.expected.pitchesMidi
      : [];
  return pianoKeyRangeForPitches([...fromStaff, ...fromExpected]);
}
