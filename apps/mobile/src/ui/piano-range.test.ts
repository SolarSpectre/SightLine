import { describe, expect, it } from "vitest";
import { scoreAnswer } from "../domain";
import {
  pianoKeyRangeForDrill,
  pianoKeyRangeForPitches,
} from "./piano-range";

describe("pianoKeyRangeForPitches", () => {
  it("returns a full chromatic octave covering the pitches", () => {
    const keys = pianoKeyRangeForPitches([60, 62, 64, 65]);
    expect(keys.length).toBeGreaterThanOrEqual(12);
    expect(keys).toContain(60);
    expect(keys).toContain(61); // C# — not in the expected answer
    expect(keys).toContain(71);
  });

  it("makes Miss reachable for a typical pitch_sequence drill", () => {
    const drill = {
      notation: {
        events: [
          { pitchMidi: 60, durationBeats: 1, startBeat: 0 },
          { pitchMidi: 62, durationBeats: 1, startBeat: 1 },
          { pitchMidi: 64, durationBeats: 1, startBeat: 2 },
          { pitchMidi: 65, durationBeats: 1, startBeat: 3 },
        ],
      },
      expected: {
        kind: "pitch_sequence" as const,
        pitchesMidi: [60, 62, 64, 65],
      },
    };
    const palette = pianoKeyRangeForDrill(drill);
    const wrong = palette.filter((p) => !drill.expected.pitchesMidi.includes(p));
    expect(wrong.length).toBeGreaterThan(0);
    const result = scoreAnswer(drill.expected, {
      kind: "midi",
      notes: wrong.slice(0, 4).map((pitchMidi, i) => ({
        pitchMidi,
        atMs: i * 100,
      })),
    });
    expect(result).toBe("miss");
  });
});
