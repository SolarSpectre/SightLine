import { describe, expect, it } from "vitest";
import { layoutStaff, staffStepToY } from "./layout";
import {
  ledgerStepsFor,
  midiToPitchName,
  midiToStaffStep,
} from "./pitch";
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

  it("draws ledgers above the staff", () => {
    expect(ledgerStepsFor(10)).toEqual([10]);
    expect(ledgerStepsFor(11)).toEqual([10]);
  });
});

describe("layoutStaff", () => {
  it("lays out treble staff lines top-to-bottom with increasing y", () => {
    const layout = layoutStaff(pianoSteps);
    expect(layout.lines).toHaveLength(5);
    for (let i = 1; i < layout.lines.length; i += 1) {
      expect(layout.lines[i]!.y).toBeGreaterThan(layout.lines[i - 1]!.y);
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
