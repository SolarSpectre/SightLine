import { describe, expect, it } from "vitest";
import {
  scoreAnswer,
  scoreInterval,
  scorePitchSequence,
  scoreRhythm,
  scoreSelfGrade,
} from "./scoring";

describe("scorePitchSequence", () => {
  it("scores exact match as hit", () => {
    expect(scorePitchSequence([60, 62, 64], [60, 62, 64])).toBe("hit");
  });

  it("scores overlapping subset as partial", () => {
    expect(scorePitchSequence([60, 62, 64], [60, 67])).toBe("partial");
  });

  it("scores no overlap as miss", () => {
    expect(scorePitchSequence([60, 62], [67, 69])).toBe("miss");
  });

  it("scores empty expected with empty actual as hit", () => {
    expect(scorePitchSequence([], [])).toBe("hit");
  });
});

describe("scoreInterval", () => {
  it("hits on equal semitones", () => {
    expect(scoreInterval(3, 3)).toBe("hit");
  });

  it("misses on unequal semitones", () => {
    expect(scoreInterval(3, 4)).toBe("miss");
  });
});

describe("scoreRhythm", () => {
  it("hits when durations match within tolerance", () => {
    expect(scoreRhythm([1, 0.5, 0.5], [1.02, 0.5, 0.48])).toBe("hit");
  });

  it("misses on length mismatch with no overlap", () => {
    expect(scoreRhythm([1, 1], [])).toBe("miss");
  });

  it("partials when some beats match on length mismatch", () => {
    expect(scoreRhythm([1, 1, 1], [1, 2])).toBe("partial");
  });
});

describe("scoreSelfGrade", () => {
  it("echoes the learner choice", () => {
    expect(scoreSelfGrade("hit")).toBe("hit");
    expect(scoreSelfGrade("miss")).toBe("miss");
    expect(scoreSelfGrade("partial")).toBe("partial");
  });
});

describe("scoreAnswer", () => {
  it("scores midi pitch sequences", () => {
    expect(
      scoreAnswer(
        { kind: "pitch_sequence", pitchesMidi: [60, 64] },
        {
          kind: "midi",
          notes: [
            { pitchMidi: 60, atMs: 0 },
            { pitchMidi: 64, atMs: 100 },
          ],
        },
      ),
    ).toBe("hit");
  });

  it("scores interval from two midi notes", () => {
    expect(
      scoreAnswer(
        { kind: "interval", semitones: 4 },
        {
          kind: "midi",
          notes: [
            { pitchMidi: 60, atMs: 0 },
            { pitchMidi: 64, atMs: 50 },
          ],
        },
      ),
    ).toBe("hit");
  });

  it("uses manual self-grade when provided", () => {
    expect(
      scoreAnswer(
        { kind: "self_grade" },
        { kind: "manual", choice: "partial" },
      ),
    ).toBe("partial");
  });

  it("returns null when sample cannot evaluate the model", () => {
    expect(
      scoreAnswer(
        { kind: "pitch_sequence", pitchesMidi: [60] },
        { kind: "pitch", hz: [440], sampleRateHz: 44100 },
      ),
    ).toBeNull();
  });
});
