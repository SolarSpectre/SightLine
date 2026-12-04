import type { LaidOutNote, NoteValue } from "./types";

export function noteValueFromBeats(durationBeats: number): NoteValue {
  if (durationBeats >= 3.5) {
    return "whole";
  }
  if (durationBeats >= 1.5) {
    return "half";
  }
  if (durationBeats >= 0.75) {
    return "quarter";
  }
  if (durationBeats >= 0.4) {
    return "eighth";
  }
  if (durationBeats > 0) {
    return "sixteenth";
  }
  return "other";
}

export function isFilledHead(value: NoteValue): boolean {
  return value !== "whole" && value !== "half";
}

export function flagCount(value: NoteValue): number {
  if (value === "eighth") {
    return 1;
  }
  if (value === "sixteenth") {
    return 2;
  }
  return 0;
}

export function stemDirectionFor(staffStep: number): "up" | "down" {
  // Mid-staff (step 4 = B4 treble) and below → stems up.
  return staffStep >= 5 ? "down" : "up";
}

export function stemEndY(
  noteY: number,
  direction: "up" | "down",
  lineSpacing: number,
): number {
  const length = lineSpacing * 3.2;
  return direction === "up" ? noteY - length : noteY + length;
}

/**
 * Assign beamGroupId for consecutive same-value flagged notes within a beat.
 * Mutates notes in place for beam fields; returns beam segments.
 */
export function assignBeams(
  notes: LaidOutNote[],
  lineSpacing: number,
): { groupId: number; x1: number; y1: number; x2: number; y2: number }[] {
  const beams: {
    groupId: number;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  }[] = [];
  let groupId = 0;
  let i = 0;
  while (i < notes.length) {
    const note = notes[i]!;
    if (note.isRest || note.flags === 0) {
      i += 1;
      continue;
    }
    const run: LaidOutNote[] = [note];
    let j = i + 1;
    while (j < notes.length) {
      const next = notes[j]!;
      if (
        next.isRest ||
        next.flags === 0 ||
        next.noteValue !== note.noteValue ||
        next.stemDirection !== note.stemDirection
      ) {
        break;
      }
      // Keep runs tight: gap at most one beat.
      const prev = run[run.length - 1]!;
      const gap =
        next.x - prev.x > 0
          ? (next.eventIndex, next.durationBeats)
          : 0;
      void gap;
      const prevEnd =
        // approximate using x spacing — beam if next starts soon
        next.x - prev.x <= 56;
      if (!prevEnd) {
        break;
      }
      run.push(next);
      j += 1;
    }

    if (run.length >= 2) {
      groupId += 1;
      for (const n of run) {
        n.beamGroupId = groupId;
        n.flags = 0; // beamed — no individual flags
      }
      const first = run[0]!;
      const last = run[run.length - 1]!;
      const dir = first.stemDirection ?? "up";
      const y =
        dir === "up"
          ? Math.min(...run.map((n) => n.stemEndY ?? n.y))
          : Math.max(...run.map((n) => n.stemEndY ?? n.y));
      const stemXOffset = dir === "up" ? 7 : -7;
      beams.push({
        groupId,
        x1: first.x + stemXOffset,
        y1: y,
        x2: last.x + stemXOffset,
        y2: y,
      });
      // Second beam for sixteenths
      if (run.every((n) => n.noteValue === "sixteenth")) {
        const dy = dir === "up" ? lineSpacing * 0.45 : -lineSpacing * 0.45;
        beams.push({
          groupId,
          x1: first.x + stemXOffset,
          y1: y + dy,
          x2: last.x + stemXOffset,
          y2: y + dy,
        });
      }
      i = j;
    } else {
      i += 1;
    }
  }
  return beams;
}
