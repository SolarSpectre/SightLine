import { describe, expect, it } from "vitest";
import { asSkillId, asUserId } from "./ids";
import { DEFAULT_ELO, emptyEstimate } from "./elo";
import {
  MIN_SIGHT_READING_RATIO,
  averageElo,
  isSightDrill,
  isTheoryDrill,
  selectSkillFocus,
} from "./skills";
import type { LearnerSnapshot } from "./types";

function snapshot(
  estimates: LearnerSnapshot["estimates"] = [],
): LearnerSnapshot {
  return {
    userId: asUserId("u1"),
    instrument: "piano",
    estimates,
    dailyGoalMinutes: 15,
  };
}

describe("skill classification", () => {
  it("classifies sight vs theory drills", () => {
    expect(isSightDrill([asSkillId("sight.pitch.treble.steps")])).toBe(true);
    expect(isTheoryDrill([asSkillId("theory.intervals.m3")])).toBe(true);
    expect(
      isSightDrill([
        asSkillId("sight.pitch.treble.steps"),
        asSkillId("theory.intervals.m3"),
      ]),
    ).toBe(false);
  });

  it("exposes the ≥60% sight-reading ratio constant", () => {
    expect(MIN_SIGHT_READING_RATIO).toBeGreaterThanOrEqual(0.6);
  });
});

describe("selectSkillFocus", () => {
  it("prefers weaker sight skills for sight_reading mode", () => {
    const weak = asSkillId("sight.pitch.treble.leaps");
    const strong = asSkillId("sight.pitch.treble.steps");
    const focus = selectSkillFocus(
      snapshot([
        { ...emptyEstimate(weak), elo: 900, samples: 4 },
        { ...emptyEstimate(strong), elo: 1200, samples: 10 },
      ]),
      "sight_reading",
      2,
      [weak, strong, asSkillId("theory.intervals.m3")],
    );
    expect(focus[0]).toBe(weak);
    expect(focus.every((id) => String(id).startsWith("sight."))).toBe(true);
  });

  it("returns theory skills for theory mode", () => {
    const focus = selectSkillFocus(snapshot(), "theory", 3, [
      asSkillId("sight.pitch.treble.steps"),
      asSkillId("theory.intervals.m3"),
      asSkillId("theory.intervals.P5"),
    ]);
    expect(focus.length).toBeGreaterThan(0);
    expect(focus.every((id) => String(id).startsWith("theory."))).toBe(true);
  });

  it("keeps a sight spine for song_linked even when theory skills are weaker", () => {
    const sightA = asSkillId("sight.pitch.treble.steps");
    const sightB = asSkillId("sight.pitch.treble.skips");
    const theoryA = asSkillId("theory.intervals.m3");
    const theoryB = asSkillId("theory.intervals.M3");
    const theoryC = asSkillId("theory.intervals.P5");
    const theoryD = asSkillId("theory.intervals.P4");
    const focus = selectSkillFocus(
      snapshot([
        { ...emptyEstimate(theoryA), elo: 700, samples: 8 },
        { ...emptyEstimate(theoryB), elo: 710, samples: 8 },
        { ...emptyEstimate(theoryC), elo: 720, samples: 8 },
        { ...emptyEstimate(theoryD), elo: 730, samples: 8 },
        { ...emptyEstimate(sightA), elo: 1200, samples: 8 },
        { ...emptyEstimate(sightB), elo: 1210, samples: 8 },
      ]),
      "song_linked",
      4,
      [sightA, sightB, theoryA, theoryB, theoryC, theoryD],
    );
    const sightShare =
      focus.filter((id) => String(id).startsWith("sight.")).length /
      focus.length;
    expect(sightShare).toBeGreaterThanOrEqual(MIN_SIGHT_READING_RATIO);
  });
});

describe("averageElo", () => {
  it("defaults to DEFAULT_ELO when focus is empty", () => {
    expect(averageElo(snapshot(), [])).toBe(DEFAULT_ELO);
  });
});
