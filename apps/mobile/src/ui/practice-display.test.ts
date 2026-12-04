import { describe, expect, it } from "vitest";
import { asISODateTime, asSessionId, type PracticeSession } from "../domain";
import { practiceDisplayIndex } from "./practice-display";

function sessionAt(index: number): PracticeSession {
  return {
    sessionId: asSessionId("s-test"),
    startedAt: asISODateTime("2026-04-04T12:00:00.000Z"),
    instrument: "piano",
    planned: [
      {
        drillId: "d0",
        skillIds: [],
        instrument: "piano",
        targetElo: 1000,
        kind: "sight_reading",
        notation: {
          clef: "treble",
          keySignature: 0,
          timeSignature: { numerator: 4, denominator: 4 },
          events: [],
        },
        prompt: "a",
        expected: { kind: "self_grade" },
      },
      {
        drillId: "d1",
        skillIds: [],
        instrument: "piano",
        targetElo: 1000,
        kind: "sight_reading",
        notation: {
          clef: "treble",
          keySignature: 0,
          timeSignature: { numerator: 4, denominator: 4 },
          events: [],
        },
        prompt: "b",
        expected: { kind: "self_grade" },
      },
    ],
    index,
    attempts: [],
  };
}

describe("practiceDisplayIndex", () => {
  it("prefers feedback.drillIndex after the engine advances session.index", () => {
    // Kills mutant that ignores feedback.drillIndex and always uses session.index.
    const session = sessionAt(1);
    expect(
      practiceDisplayIndex(session, { result: "hit", drillIndex: 0 }),
    ).toBe(0);
    expect(practiceDisplayIndex(session)).toBe(1);
  });

  it("keeps the final answered drill while index is past the plan", () => {
    const session = sessionAt(2);
    expect(
      practiceDisplayIndex(session, { result: "miss", drillIndex: 1 }),
    ).toBe(1);
  });
});
