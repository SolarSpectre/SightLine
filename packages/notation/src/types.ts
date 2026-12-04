/** Minimal notation types for layout (mirrors domain NotationSnippet). */

export type Clef = "treble" | "bass";

export type NotationEvent = {
  pitchMidi?: number;
  durationBeats: number;
  startBeat: number;
};

export type NotationSnippet = {
  clef: Clef;
  keySignature: number;
  timeSignature: { numerator: number; denominator: number };
  tempoBpm?: number;
  events: NotationEvent[];
};

export type Point = { x: number; y: number };

export type StaffLine = {
  y: number;
};

export type LaidOutNote = {
  /** Index into snippet.events */
  eventIndex: number;
  pitchMidi: number | null;
  isRest: boolean;
  /** Staff step: 0 = bottom line, +1 = next space/line upward. */
  staffStep: number;
  x: number;
  y: number;
  durationBeats: number;
  /** Ledger line staff steps that must be drawn for this note. */
  ledgerSteps: number[];
};

export type StaffLayout = {
  width: number;
  height: number;
  staffTop: number;
  lineSpacing: number;
  clef: Clef;
  clefX: number;
  clefY: number;
  lines: StaffLine[];
  notes: LaidOutNote[];
  /** Total beats spanned (max start+duration). */
  totalBeats: number;
};

export type LayoutOptions = {
  width?: number;
  height?: number;
  paddingX?: number;
  staffTop?: number;
  lineSpacing?: number;
  /** Horizontal pixels per beat. */
  pxPerBeat?: number;
};
