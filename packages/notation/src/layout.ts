import { keySignatureMarks, ledgerStepsFor, spellPitch } from "./pitch";
import {
  assignBeams,
  flagCount,
  isFilledHead,
  noteValueFromBeats,
  stemDirectionFor,
  stemEndY,
} from "./rhythm";
import type {
  LaidOutNote,
  LayoutOptions,
  NotationSnippet,
  StaffLayout,
  StaffLine,
} from "./types";

/** Space for the clef glyph alone (ink of 𝄞 at ~48px reaches past x=55). */
export const CLEF_RESERVE_PX = 56;
export const KEY_SIG_SPACING = 10;
export const TIME_SIG_WIDTH = 22;
/** Minimum gap from clefX to first notehead center so glyphs do not collide. */
export const MIN_CLEF_TO_NOTE_GAP = 48;

const DEFAULTS = {
  width: 360,
  height: 160,
  paddingX: 16,
  staffTop: 48,
  lineSpacing: 12,
  pxPerBeat: 48,
} as const;

/**
 * Pure staff layout from a NotationSnippet.
 * Y grows downward (SVG). Staff step 0 maps to the bottom line.
 */
export function layoutStaff(
  snippet: NotationSnippet,
  options: LayoutOptions = {},
): StaffLayout {
  const width = options.width ?? DEFAULTS.width;
  const height = options.height ?? DEFAULTS.height;
  const paddingX = options.paddingX ?? DEFAULTS.paddingX;
  const staffTop = options.staffTop ?? DEFAULTS.staffTop;
  const lineSpacing = options.lineSpacing ?? DEFAULTS.lineSpacing;
  const pxPerBeat = options.pxPerBeat ?? DEFAULTS.pxPerBeat;

  const lines: StaffLine[] = [];
  for (let i = 0; i < 5; i += 1) {
    lines.push({ y: staffTop + i * lineSpacing });
  }

  const clefX = paddingX + 8;
  const clefY = staffTop + 2 * lineSpacing;

  const keyStartX = paddingX + CLEF_RESERVE_PX;
  const keyAccidentals = keySignatureMarks(
    snippet.keySignature,
    snippet.clef,
    keyStartX,
    staffTop,
    lineSpacing,
    KEY_SIG_SPACING,
  );
  const keyWidth =
    keyAccidentals.length > 0
      ? keyAccidentals.length * KEY_SIG_SPACING + 6
      : 0;

  const timeX = keyStartX + keyWidth;
  const timeSignature = {
    numerator: snippet.timeSignature.numerator,
    denominator: snippet.timeSignature.denominator,
    x: timeX,
    y: staffTop + 2 * lineSpacing,
  };

  const clefReserve = CLEF_RESERVE_PX + keyWidth + TIME_SIG_WIDTH;
  const noteStartX = paddingX + clefReserve;

  let totalBeats = 0;
  for (const event of snippet.events) {
    totalBeats = Math.max(totalBeats, event.startBeat + event.durationBeats);
  }
  if (totalBeats <= 0) {
    totalBeats = snippet.timeSignature.numerator || 4;
  }

  const notes: LaidOutNote[] = snippet.events.map((event, eventIndex) => {
    const isRest = event.pitchMidi == null;
    const spelled = isRest
      ? { staffStep: 4, accidental: null }
      : spellPitch(event.pitchMidi!, snippet.clef, snippet.keySignature);
    const noteValue = noteValueFromBeats(event.durationBeats);
    const filled = isFilledHead(noteValue);
    const stemDirection =
      isRest || noteValue === "whole"
        ? null
        : stemDirectionFor(spelled.staffStep);
    const y = staffStepToY(spelled.staffStep, staffTop, lineSpacing);
    const x = noteStartX + event.startBeat * pxPerBeat;
    const flags =
      stemDirection && noteValue !== "half" ? flagCount(noteValue) : 0;
    return {
      eventIndex,
      pitchMidi: event.pitchMidi ?? null,
      isRest,
      staffStep: spelled.staffStep,
      x,
      y,
      durationBeats: event.durationBeats,
      ledgerSteps: isRest ? [] : ledgerStepsFor(spelled.staffStep),
      accidental: spelled.accidental,
      noteValue,
      filled,
      stemDirection,
      stemEndY:
        stemDirection == null
          ? null
          : stemEndY(y, stemDirection, lineSpacing),
      flags,
      beamGroupId: null,
    };
  });

  const beams = assignBeams(notes, lineSpacing);

  const maxNoteX = notes.reduce((m, n) => Math.max(m, n.x + 28), noteStartX);
  const computedWidth = Math.max(width, maxNoteX + paddingX);

  // Grow height so extreme ledger notes stay inside the viewBox.
  let minY = staffTop;
  let maxY = staffTop + 4 * lineSpacing;
  for (const note of notes) {
    minY = Math.min(minY, note.y - 12, note.stemEndY ?? note.y);
    maxY = Math.max(maxY, note.y + 12, note.stemEndY ?? note.y);
    for (const step of note.ledgerSteps) {
      const ly = staffStepToY(step, staffTop, lineSpacing);
      minY = Math.min(minY, ly - 4);
      maxY = Math.max(maxY, ly + 4);
    }
  }
  const topPad = Math.max(16, staffTop - minY + 8);
  const bottomPad = Math.max(16, maxY - (staffTop + 4 * lineSpacing) + 8);
  const computedHeight = Math.max(
    height,
    topPad + 4 * lineSpacing + bottomPad,
  );

  return {
    width: computedWidth,
    height: computedHeight,
    staffTop,
    lineSpacing,
    clefReserve,
    noteStartX,
    clef: snippet.clef,
    clefX,
    clefY,
    keySignature: snippet.keySignature,
    keyAccidentals,
    timeSignature,
    lines,
    notes,
    beams,
    totalBeats,
  };
}

/** Convert staff step to SVG y (step 0 = bottom line). */
export function staffStepToY(
  staffStep: number,
  staffTop: number,
  lineSpacing: number,
): number {
  return staffTop + (8 - staffStep) * (lineSpacing / 2);
}

export { beatsToMs } from "./tempo";
