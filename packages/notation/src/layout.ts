import { ledgerStepsFor, midiToStaffStep } from "./pitch";
import type {
  LaidOutNote,
  LayoutOptions,
  NotationSnippet,
  StaffLayout,
  StaffLine,
} from "./types";

const DEFAULTS = {
  width: 360,
  height: 140,
  paddingX: 16,
  staffTop: 36,
  lineSpacing: 12,
  pxPerBeat: 48,
  clefReserve: 44,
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
    // i=0 is top line (staff step 8); i=4 is bottom (staff step 0)
    lines.push({ y: staffTop + i * lineSpacing });
  }

  const noteStartX = paddingX + DEFAULTS.clefReserve;
  let totalBeats = 0;
  for (const event of snippet.events) {
    totalBeats = Math.max(totalBeats, event.startBeat + event.durationBeats);
  }
  if (totalBeats <= 0) {
    totalBeats = snippet.timeSignature.numerator || 4;
  }

  const notes: LaidOutNote[] = snippet.events.map((event, eventIndex) => {
    const isRest = event.pitchMidi == null;
    const staffStep = isRest
      ? 4 // rest hangs around middle staff
      : midiToStaffStep(event.pitchMidi!, snippet.clef);
    const y = staffStepToY(staffStep, staffTop, lineSpacing);
    const x = noteStartX + event.startBeat * pxPerBeat;
    return {
      eventIndex,
      pitchMidi: event.pitchMidi ?? null,
      isRest,
      staffStep,
      x,
      y,
      durationBeats: event.durationBeats,
      ledgerSteps: isRest ? [] : ledgerStepsFor(staffStep),
    };
  });

  // Clef glyph sits centered on the staff vertically.
  const clefY = staffTop + 2 * lineSpacing;
  const clefX = paddingX + 8;

  // Grow width if notes spill past the default box.
  const maxNoteX = notes.reduce((m, n) => Math.max(m, n.x + 24), noteStartX);
  const computedWidth = Math.max(width, maxNoteX + paddingX);

  return {
    width: computedWidth,
    height,
    staffTop,
    lineSpacing,
    clef: snippet.clef,
    clefX,
    clefY,
    lines,
    notes,
    totalBeats,
  };
}

/** Convert staff step to SVG y (step 0 = bottom line). */
export function staffStepToY(
  staffStep: number,
  staffTop: number,
  lineSpacing: number,
): number {
  // Bottom line (step 0) is staffTop + 4*lineSpacing.
  return staffTop + (8 - staffStep) * (lineSpacing / 2);
}

export { beatsToMs } from "./tempo";
