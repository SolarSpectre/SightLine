import { describe, expect, it } from "vitest";
import { asSkillId, MIN_SIGHT_READING_RATIO } from "../domain";
import { InMemoryContentCatalog } from "./in-memory-content-catalog";
import { countByKind, loadContentPackV1 } from "./load-content-pack";

describe("content pack v1", () => {
  const pack = loadContentPackV1();

  it("includes ~20 sight-reading and ~10 theory drills", () => {
    const counts = countByKind(pack);
    expect(counts.sightReading).toBe(20);
    expect(counts.theory).toBe(10);
    expect(pack.contentVersion).toBe("1.0.0");
  });

  it("uses treble clef only with NotationSnippet data", () => {
    for (const drill of pack.drills) {
      expect(drill.notation.clef).toBe("treble");
      expect(drill.notation.events.length).toBeGreaterThan(0);
      expect(drill.prompt.length).toBeGreaterThan(0);
    }
  });

  it("covers piano and voice ranges in sight-reading drills", () => {
    const sight = pack.drills.filter((d) => d.kind === "sight_reading");
    expect(sight.some((d) => d.instrument === "piano")).toBe(true);
    expect(sight.some((d) => d.instrument === "voice")).toBe(true);
    expect(
      sight.some((d) =>
        d.skillIds.some((id) => String(id).includes("piano.range")),
      ),
    ).toBe(true);
    expect(
      sight.some((d) =>
        d.skillIds.some((id) => String(id).includes("voice.range")),
      ),
    ).toBe(true);
  });
});

describe("InMemoryContentCatalog.pickDrills", () => {
  const catalog = new InMemoryContentCatalog(loadContentPackV1());

  it("returns getLesson for known lessons", () => {
    const lesson = catalog.getLesson("lesson-sight-basics");
    expect(lesson.title).toMatch(/sight/i);
    expect(lesson.drillIds.length).toBeGreaterThan(0);
  });

  it("throws on unknown lesson", () => {
    expect(() => catalog.getLesson("missing")).toThrow(/Unknown lesson/);
  });

  it("filters by instrument", () => {
    const drills = catalog.pickDrills({
      instrument: "voice",
      skillFocus: [asSkillId("sight.pitch.treble.steps")],
      count: 5,
      difficultyBand: 1000,
    });
    expect(drills.length).toBeGreaterThan(0);
    expect(drills.every((d) => d.instrument === "voice")).toBe(true);
  });

  it("adapts toward skill focus and difficulty band", () => {
    const focus = [asSkillId("sight.pitch.treble.leaps")];
    const drills = catalog.pickDrillsDetailed({
      instrument: "piano",
      skillFocus: focus,
      count: 4,
      difficultyBand: 1200,
      plan: "sight_reading",
    });
    expect(drills.length).toBe(4);
    const withFocus = drills.filter((d) =>
      d.skillIds.some((id) => String(id) === "sight.pitch.treble.leaps"),
    );
    expect(withFocus.length).toBeGreaterThan(0);
  });

  it("keeps ≥60% sight reading in default mixed plans", () => {
    const count = 10;
    const drills = catalog.pickDrillsDetailed({
      instrument: "piano",
      skillFocus: [
        asSkillId("sight.pitch.treble.steps"),
        asSkillId("theory.intervals.m3"),
      ],
      count,
      difficultyBand: 1000,
      plan: "mixed",
    });
    expect(drills.length).toBe(count);
    const sightShare =
      drills.filter((d) =>
        d.skillIds.some((id) => String(id).startsWith("sight.")),
      ).length / drills.length;
    expect(sightShare).toBeGreaterThanOrEqual(MIN_SIGHT_READING_RATIO);
  });

  it("restricts to theory drills for theory plans", () => {
    const drills = catalog.pickDrillsDetailed({
      instrument: "piano",
      skillFocus: [asSkillId("theory.intervals.M3")],
      count: 3,
      difficultyBand: 1000,
      plan: "theory",
    });
    expect(drills.length).toBeGreaterThan(0);
    expect(
      drills.every((d) =>
        d.skillIds.every((id) => String(id).startsWith("theory.")),
      ),
    ).toBe(true);
  });
});
