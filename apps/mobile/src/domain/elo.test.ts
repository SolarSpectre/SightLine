import { describe, expect, it } from "vitest";
import { asSkillId } from "./ids";
import {
  DEFAULT_ELO,
  applyAttemptsToEstimates,
  emptyEstimate,
  expectedScore,
  resultScore,
  updateElo,
} from "./elo";
import type { Attempt } from "./types";

describe("resultScore", () => {
  it("maps hit to 1 and treats partial like miss (0)", () => {
    expect(resultScore("hit")).toBe(1);
    expect(resultScore("partial")).toBe(0);
    expect(resultScore("miss")).toBe(0);
  });
});

describe("expectedScore", () => {
  it("is 0.5 when elo equals opponent", () => {
    expect(expectedScore(1000, 1000)).toBeCloseTo(0.5);
  });

  it("favors the higher-rated player", () => {
    expect(expectedScore(1200, 1000)).toBeGreaterThan(0.5);
    expect(expectedScore(800, 1000)).toBeLessThan(0.5);
  });
});

describe("updateElo", () => {
  it("raises elo on a hit against equal opponent", () => {
    const skillId = asSkillId("sight.pitch.treble.steps");
    const before = emptyEstimate(skillId, "2026-12-04T12:00:00.000Z");
    const after = updateElo(before, "hit", {
      at: "2026-12-04T12:01:00.000Z",
    });
    expect(after.elo).toBeGreaterThan(DEFAULT_ELO);
    expect(after.samples).toBe(1);
    expect(after.updatedAt).toBe("2026-12-04T12:01:00.000Z");
  });

  it("lowers elo on a miss against equal opponent", () => {
    const skillId = asSkillId("theory.intervals.m3");
    const before = emptyEstimate(skillId, "2026-12-04T12:00:00.000Z");
    const after = updateElo(before, "miss", {
      at: "2026-12-04T12:01:00.000Z",
    });
    expect(after.elo).toBeLessThan(DEFAULT_ELO);
  });

  it("does not raise elo on a partial against a harder drill", () => {
    const skillId = asSkillId("sight.pitch.treble.skips");
    const before = emptyEstimate(skillId, "2026-12-04T12:00:00.000Z");
    const after = updateElo(before, "partial", {
      opponentElo: 1050,
      at: "2026-12-04T12:01:00.000Z",
    });
    expect(after.elo).toBeLessThanOrEqual(before.elo);
  });

  it("does not mutate the original estimate", () => {
    const skillId = asSkillId("sight.pitch.treble.steps");
    const before = emptyEstimate(skillId, "2026-12-04T12:00:00.000Z");
    updateElo(before, "hit");
    expect(before.elo).toBe(DEFAULT_ELO);
    expect(before.samples).toBe(0);
  });
});

describe("applyAttemptsToEstimates", () => {
  it("updates skills linked to each drill", () => {
    const skillA = asSkillId("sight.pitch.treble.steps");
    const skillB = asSkillId("theory.intervals.m3");
    const skillIdsByDrill = new Map<string, readonly ReturnType<typeof asSkillId>[]>([
      ["drill-1", [skillA]],
      ["drill-2", [skillB]],
    ]);

    const attempts: Attempt[] = [
      {
        drillId: "drill-1",
        at: "2026-12-04T12:00:00.000Z" as Attempt["at"],
        result: "hit",
      },
      {
        drillId: "drill-2",
        at: "2026-12-04T12:01:00.000Z" as Attempt["at"],
        result: "miss",
      },
    ];

    const next = applyAttemptsToEstimates([], attempts, skillIdsByDrill);
    const a = next.find((e) => e.skillId === skillA);
    const b = next.find((e) => e.skillId === skillB);
    expect(a?.elo).toBeGreaterThan(DEFAULT_ELO);
    expect(b?.elo).toBeLessThan(DEFAULT_ELO);
  });
});
