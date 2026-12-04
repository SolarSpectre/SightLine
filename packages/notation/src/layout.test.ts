import { describe, expect, it } from "vitest";
import { buildStaffDrawables } from "./drawables";
import {
  CLEF_RESERVE_PX,
  MIN_CLEF_TO_NOTE_GAP,
  layoutStaff,
  staffStepToY,
} from "./layout";
import {
  ledgerStepsFor,
  midiToPitchName,
  midiToStaffStep,
  spellPitch,
} from "./pitch";
import { noteValueFromBeats } from "./rhythm";
import { beatsToMs } from "./tempo";
import type { NotationSnippet } from "./types";

const pianoSteps: NotationSnippet = {
  clef: "treble",
  keySignature: 0,
  timeSignature: { numerator: 4, denominator: 4 },
  tempoBpm: 80,
  events: [
    { pitchMidi: 60, durationBeats: 1, startBeat: 0 }, // C4 ledger
    { pitchMidi: 62, durationBeats: 1, startBeat: 1 }, // D4
    { pitchMidi: 64, durationBeats: 1, startBeat: 2 }, // E4 bottom line
    { pitchMidi: 65, durationBeats: 1, startBeat: 3 }, // F4
  ],
};

describe("midiToStaffStep", () => {
  it("places E4 on treble bottom line (step 0)", () => {
    expect(midiToStaffStep(64, "treble")).toBe(0);
  });

  it("places G4 on treble second line (step 2)", () => {
    expect(midiToStaffStep(67, "treble")).toBe(2);
  });

  it("places C4 two steps below the staff (middle C ledger)", () => {
    expect(midiToStaffStep(60, "treble")).toBe(-2);
  });

  it("places bass bottom-line G2 at step 0", () => {
    expect(midiToStaffStep(43, "bass")).toBe(0);
  });
});

describe("ledgerStepsFor", () => {
  it("draws one ledger for middle C (step -2)", () => {
    expect(ledgerStepsFor(-2)).toEqual([-2]);
  });

  it("draws no ledger for D4 in the space below the staff (step -1)", () => {
    expect(ledgerStepsFor(-1)).toEqual([]);
  });

  it("draws no ledger for notes on the staff", () => {
    expect(ledgerStepsFor(0)).toEqual([]);
    expect(ledgerStepsFor(4)).toEqual([]);
    expect(ledgerStepsFor(8)).toEqual([]);
  });

  it("draws two ledgers for C6 above the staff (steps 10 and 12)", () => {
    // C6 MIDI 84 → staff step 12 on treble; kills upper-ledger +=4 mutant.
    expect(midiToStaffStep(84, "treble")).toBe(12);
    expect(ledgerStepsFor(12)).toEqual([10, 12]);
  });
});

describe("spellPitch / keySignature", () => {
  it("puts C and C# on the same staff step but marks C# with a sharp", () => {
    const c = spellPitch(60, "treble", 0);
    const cs = spellPitch(61, "treble", 0);
    expect(c.staffStep).toBe(cs.staffStep);
    expect(c.accidental).toBeNull();
    expect(cs.accidental).toBe("sharp");
  });

  it("omits the notehead sharp for F# when the key signature has two sharps", () => {
    const inC = spellPitch(66, "treble", 0);
    const inD = spellPitch(66, "treble", 2);
    expect(inC.accidental).toBe("sharp");
    expect(inD.accidental).toBeNull();
    expect(inC.staffStep).toBe(inD.staffStep);
  });

  it("lays out key-signature accidentals and a time signature", () => {
    const layout = layoutStaff({
      ...pianoSteps,
      keySignature: 2,
      events: [{ pitchMidi: 66, durationBeats: 1, startBeat: 0 }],
    });
    expect(layout.keyAccidentals).toHaveLength(2);
    expect(layout.keyAccidentals.every((m) => m.kind === "sharp")).toBe(true);
    expect(layout.timeSignature.numerator).toBe(4);
    expect(layout.timeSignature.denominator).toBe(4);
    expect(layout.notes[0]!.accidental).toBeNull();
  });
});

describe("rhythm layout", () => {
  it("marks half notes hollow with stems and quarters filled", () => {
    const layout = layoutStaff({
      ...pianoSteps,
      events: [
        { pitchMidi: 64, durationBeats: 2, startBeat: 0 },
        { pitchMidi: 67, durationBeats: 1, startBeat: 2 },
      ],
    });
    const half = layout.notes[0]!;
    const quarter = layout.notes[1]!;
    expect(half.noteValue).toBe("half");
    expect(half.filled).toBe(false);
    expect(half.stemDirection).not.toBeNull();
    expect(quarter.noteValue).toBe("quarter");
    expect(quarter.filled).toBe(true);
  });

  it("beams consecutive eighths and exposes time signature in drawables", () => {
    const layout = layoutStaff({
      ...pianoSteps,
      events: [
        { pitchMidi: 64, durationBeats: 0.5, startBeat: 0 },
        { pitchMidi: 65, durationBeats: 0.5, startBeat: 0.5 },
        { pitchMidi: 67, durationBeats: 0.5, startBeat: 1 },
        { pitchMidi: 69, durationBeats: 0.5, startBeat: 1.5 },
      ],
    });
    expect(layout.notes.every((n) => n.noteValue === "eighth")).toBe(true);
    expect(layout.beams.length).toBeGreaterThan(0);
    expect(noteValueFromBeats(0.5)).toBe("eighth");

    const drawables = buildStaffDrawables(layout);
    expect(drawables.some((d) => d.kind === "beam")).toBe(true);
    expect(drawables.some((d) => d.kind === "timeSignature")).toBe(true);
    expect(drawables.some((d) => d.kind === "stem")).toBe(true);
  });
});

describe("layoutStaff geometry", () => {
  it("lays out treble staff lines top-to-bottom with increasing y", () => {
    const layout = layoutStaff(pianoSteps);
    expect(layout.lines).toHaveLength(5);
    for (let i = 1; i < layout.lines.length; i += 1) {
      expect(layout.lines[i]!.y).toBeGreaterThan(layout.lines[i - 1]!.y);
    }
  });

  it("reserves clef space so the first note starts after CLEF_RESERVE_PX", () => {
    // Kills clefReserve→0 mutant: noteStartX must include the reserve.
    const layout = layoutStaff(pianoSteps, { paddingX: 16 });
    expect(layout.clefReserve).toBeGreaterThanOrEqual(CLEF_RESERVE_PX);
    expect(layout.noteStartX).toBe(16 + layout.clefReserve);
    expect(layout.notes[0]!.x).toBeGreaterThanOrEqual(layout.noteStartX);
    expect(layout.notes[0]!.x).toBeGreaterThan(layout.clefX + 20);
  });

  it("keeps beat-0 noteheads clear of the clef glyph", () => {
    const layout = layoutStaff(pianoSteps, { paddingX: 16 });
    const beat0 = layout.notes[0]!;
    expect(beat0.x - layout.clefX).toBeGreaterThanOrEqual(MIN_CLEF_TO_NOTE_GAP);
    // Review measured clef ink to ~x58 at font 52; our first note must clear that band.
    expect(beat0.x).toBeGreaterThanOrEqual(70);
  });

  it("grows height so extreme ledger notes stay inside the viewBox", () => {
    const layout = layoutStaff({
      ...pianoSteps,
      events: [
        { pitchMidi: 48, durationBeats: 1, startBeat: 0 }, // C3
        { pitchMidi: 88, durationBeats: 1, startBeat: 1 }, // E6
      ],
    });
    for (const note of layout.notes) {
      expect(note.y).toBeGreaterThan(0);
      expect(note.y).toBeLessThan(layout.height);
    }
  });

  it("orders note x by startBeat and keeps C4 below the bottom line", () => {
    const layout = layoutStaff(pianoSteps, { pxPerBeat: 40 });
    expect(layout.notes).toHaveLength(4);
    expect(layout.notes[0]!.x).toBeLessThan(layout.notes[1]!.x);
    expect(layout.notes[1]!.x).toBeLessThan(layout.notes[2]!.x);

    const bottomY = layout.lines[4]!.y;
    const c4 = layout.notes[0]!;
    expect(c4.pitchMidi).toBe(60);
    expect(c4.y).toBeGreaterThan(bottomY);
    expect(c4.ledgerSteps).toEqual([-2]);
  });

  it("places E4 on the bottom staff line y", () => {
    const layout = layoutStaff(pianoSteps);
    const e4 = layout.notes.find((n) => n.pitchMidi === 64)!;
    expect(e4.y).toBe(layout.lines[4]!.y);
    expect(e4.y).toBe(
      staffStepToY(0, layout.staffTop, layout.lineSpacing),
    );
  });

  it("marks rests without pitch and without ledgers", () => {
    const snippet: NotationSnippet = {
      ...pianoSteps,
      events: [{ durationBeats: 1, startBeat: 0 }],
    };
    const layout = layoutStaff(snippet);
    expect(layout.notes[0]!.isRest).toBe(true);
    expect(layout.notes[0]!.pitchMidi).toBeNull();
    expect(layout.notes[0]!.ledgerSteps).toEqual([]);
  });

  it("reports totalBeats from the farthest event end", () => {
    const layout = layoutStaff(pianoSteps);
    expect(layout.totalBeats).toBe(4);
  });
});

describe("buildStaffDrawables", () => {
  it("emits a ledger drawable for every ledger step including C6", () => {
    // Kills StaffView ledger-removal mutant: drawables are what StaffView renders.
    const layout = layoutStaff({
      ...pianoSteps,
      events: [
        { pitchMidi: 60, durationBeats: 1, startBeat: 0 },
        { pitchMidi: 84, durationBeats: 1, startBeat: 1 },
      ],
    });
    const c6 = layout.notes.find((n) => n.pitchMidi === 84)!;
    expect(c6.ledgerSteps).toEqual([10, 12]);

    const drawables = buildStaffDrawables(layout);
    const ledgers = drawables.filter((d) => d.kind === "ledger");
    expect(ledgers.length).toBeGreaterThanOrEqual(3); // C4×1 + C6×2
    const c6Ledgers = ledgers.filter((d) => d.eventIndex === c6.eventIndex);
    expect(c6Ledgers).toHaveLength(2);
  });

  it("emits accidental drawables for chromatic pitches in C major", () => {
    const layout = layoutStaff({
      ...pianoSteps,
      events: [{ pitchMidi: 66, durationBeats: 1, startBeat: 0 }],
    });
    const drawables = buildStaffDrawables(layout);
    expect(
      drawables.some(
        (d) => d.kind === "accidental" && d.accidental === "sharp",
      ),
    ).toBe(true);
  });
});

describe("beatsToMs / midiToPitchName", () => {
  it("converts beats at a tempo", () => {
    expect(beatsToMs(1, 60)).toBe(1000);
    expect(beatsToMs(2, 120)).toBe(1000);
  });

  it("rejects non-positive tempo", () => {
    expect(() => beatsToMs(1, 0)).toThrow(/positive/);
  });

  it("names MIDI pitches", () => {
    expect(midiToPitchName(60)).toBe("C4");
    expect(midiToPitchName(69)).toBe("A4");
  });
});
