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

export type AccidentalKind = "sharp" | "flat" | "natural";

export type NoteValue =
  | "whole"
  | "half"
  | "quarter"
  | "eighth"
  | "sixteenth"
  | "other";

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
  /** Accidental drawn immediately before the notehead, if any. */
  accidental: AccidentalKind | null;
  noteValue: NoteValue;
  /** Hollow heads for whole/half; filled for shorter. */
  filled: boolean;
  stemDirection: "up" | "down" | null;
  stemEndY: number | null;
  /** Number of flags when unbeamed (eighth=1, sixteenth=2). */
  flags: number;
  /** Shared id for beamed runs; null when not beamed. */
  beamGroupId: number | null;
};

export type KeySignatureMark = {
  kind: "sharp" | "flat";
  staffStep: number;
  x: number;
  y: number;
};

export type TimeSignatureLayout = {
  numerator: number;
  denominator: number;
  x: number;
  y: number;
};

export type BeamLayout = {
  groupId: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
};

export type StaffLayout = {
  width: number;
  height: number;
  staffTop: number;
  lineSpacing: number;
  /** Horizontal space reserved after padding for clef + key + time. */
  clefReserve: number;
  /** X where the first note column begins (paddingX + clefReserve). */
  noteStartX: number;
  clef: Clef;
  clefX: number;
  clefY: number;
  keySignature: number;
  keyAccidentals: KeySignatureMark[];
  timeSignature: TimeSignatureLayout;
  lines: StaffLine[];
  notes: LaidOutNote[];
  beams: BeamLayout[];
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

/** Drawable primitives produced for StaffView (testable without RN). */
export type StaffDrawable =
  | { kind: "staffLine"; y: number; x1: number; x2: number }
  | { kind: "clef"; clef: Clef; x: number; y: number }
  | {
      kind: "keyAccidental";
      accidental: "sharp" | "flat";
      x: number;
      y: number;
    }
  | {
      kind: "timeSignature";
      numerator: number;
      denominator: number;
      x: number;
      y: number;
    }
  | { kind: "ledger"; x1: number; x2: number; y: number; eventIndex: number }
  | {
      kind: "accidental";
      accidental: AccidentalKind;
      x: number;
      y: number;
      eventIndex: number;
    }
  | {
      kind: "notehead";
      x: number;
      y: number;
      filled: boolean;
      eventIndex: number;
    }
  | {
      kind: "stem";
      x: number;
      y1: number;
      y2: number;
      eventIndex: number;
    }
  | {
      kind: "flag";
      x: number;
      y: number;
      count: number;
      direction: "up" | "down";
      eventIndex: number;
    }
  | {
      kind: "beam";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      groupId: number;
    }
  | { kind: "rest"; x: number; y: number; eventIndex: number };
