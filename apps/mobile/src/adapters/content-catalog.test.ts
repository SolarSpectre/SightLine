import { describe, expect, it } from "vitest";
import {
  asSkillId,
  MIN_SIGHT_READING_RATIO,
  scoreAnswer,
  staffPitchesMidi,
  notationFillsBars,
  expectedMatchesStaff,
} from "../domain";
import {
  InMemoryContentCatalog,
  OVERLAP_SCORE_WEIGHT,
  scoreDrill,
  type ContentPack,
} from "./in-memory-content-catalog";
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
  });

  it("fills whole bars for every drill time signature", () => {
    for (const drill of pack.drills) {
      expect(
        notationFillsBars(drill.notation),
        `${drill.drillId} must fill whole bars`,
      ).toBe(true);
    }
  });

  it("keeps pitch-sequence answers locked to written staff pitches", () => {
    for (const drill of pack.drills) {
      expect(expectedMatchesStaff(drill.expected, drill.notation)).toBe(true);
    }
  });

  it("scores a hit when every pitch-sequence drill is played as written", () => {
    const pitchDrills = pack.drills.filter(
      (d) => d.expected.kind === "pitch_sequence",
    );
    expect(pitchDrills.length).toBeGreaterThan(0);
    for (const drill of pitchDrills) {
      const staff = staffPitchesMidi(drill.notation);
      const outcome = scoreAnswer(drill.expected, {
        kind: "midi",
        notes: staff.map((pitchMidi, i) => ({ pitchMidi, atMs: i * 100 })),
      });
      expect(outcome, `${drill.drillId} played as written`).toBe("hit");
    }
  });
});

describe("loadContentPackV1 validation", () => {
  const base = loadContentPackV1();

  function rawFrom(pack: ContentPack) {
    return JSON.parse(JSON.stringify(pack)) as unknown;
  }

  it("rejects non-treble clefs", () => {
    const raw = rawFrom(base) as {
      drills: { notation: { clef: string } }[];
    };
    raw.drills[0]!.notation.clef = "bass";
    expect(() => loadContentPackV1(raw)).toThrow(/clef/);
  });

  it("rejects out-of-range voice pitches", () => {
    const raw = rawFrom(base) as {
      drills: {
        drillId: string;
        instrument: string;
        notation: { events: { pitchMidi?: number }[] };
      }[];
    };
    const voice = raw.drills.find((d) => d.instrument === "voice")!;
    voice.notation.events[0]!.pitchMidi = 100;
    expect(() => loadContentPackV1(raw)).toThrow(/voice range/);
  });

  it("rejects negative durations", () => {
    const raw = rawFrom(base) as {
      drills: { notation: { events: { durationBeats: number }[] } }[];
    };
    raw.drills[0]!.notation.events[0]!.durationBeats = -1;
    expect(() => loadContentPackV1(raw)).toThrow(/durationBeats/);
  });

  it("rejects non-numeric targetElo", () => {
    const raw = rawFrom(base) as { drills: { targetElo: unknown }[] };
    raw.drills[0]!.targetElo = "hard";
    expect(() => loadContentPackV1(raw)).toThrow(/targetElo/);
  });

  it("rejects unknown skills", () => {
    const raw = rawFrom(base) as { drills: { skillIds: string[] }[] };
    raw.drills[0]!.skillIds = ["theory.made.up"];
    expect(() => loadContentPackV1(raw)).toThrow(/unknown skill/);
  });

  it("rejects duplicate drill ids", () => {
    const raw = rawFrom(base) as { drills: unknown[] };
    raw.drills.push(JSON.parse(JSON.stringify(raw.drills[0])));
    expect(() => loadContentPackV1(raw)).toThrow(/Duplicate drill id/);
  });

  it("rejects dangling lesson drill ids", () => {
    const raw = rawFrom(base) as {
      lessons: { drillIds: string[] }[];
    };
    raw.lessons[0]!.drillIds.push("missing-drill");
    expect(() => loadContentPackV1(raw)).toThrow(/unknown drill/);
  });

  it("rejects staff/expected pitch mismatches", () => {
    const raw = rawFrom(base) as {
      drills: {
        expected: { kind: string; pitchesMidi?: number[] };
      }[];
    };
    const pitch = raw.drills.find((d) => d.expected.kind === "pitch_sequence")!;
    pitch.expected.pitchesMidi = [1, 2, 3];
    expect(() => loadContentPackV1(raw)).toThrow(/does not match staff/);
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
    const drills = catalog.pickDrills({
      instrument: "piano",
      skillFocus: focus,
      count: 4,
      difficultyBand: 1200,
      plan: "sight_reading",
    });
    expect(drills.length).toBe(4);
    expect(
      drills.some((d) =>
        d.skillIds.some((id) => String(id) === "sight.pitch.treble.leaps"),
      ),
    ).toBe(true);
  });

  it("keeps ≥60% sight reading even when theory ranks higher", () => {
    // Synthetic pack: every theory drill outscores every sight drill on overlap,
    // so removing pickMixedPlan would return 100% theory.
    const focus = [asSkillId("theory.intervals.m3")];
    const mini: ContentPack = {
      contentVersion: "test",
      lessons: [],
      drills: [
        ...Array.from({ length: 4 }, (_, i) => ({
          drillId: `t-${i}`,
          skillIds: focus,
          instrument: "piano" as const,
          kind: "theory" as const,
          targetElo: 1000,
          prompt: "theory",
          notation: {
            clef: "treble" as const,
            keySignature: 0,
            timeSignature: { numerator: 4, denominator: 4 },
            events: [{ pitchMidi: 60, durationBeats: 4, startBeat: 0 }],
          },
          expected: { kind: "interval" as const, semitones: 3 },
        })),
        ...Array.from({ length: 4 }, (_, i) => ({
          drillId: `s-${i}`,
          skillIds: [asSkillId("sight.pitch.treble.steps")],
          instrument: "piano" as const,
          kind: "sight_reading" as const,
          targetElo: 1000,
          prompt: "sight",
          notation: {
            clef: "treble" as const,
            keySignature: 0,
            timeSignature: { numerator: 4, denominator: 4 },
            events: [{ pitchMidi: 60, durationBeats: 4, startBeat: 0 }],
          },
          expected: { kind: "pitch_sequence" as const, pitchesMidi: [60] },
        })),
      ],
    };
    const cat = new InMemoryContentCatalog(mini);
    const count = 5;
    const drills = cat.pickDrills({
      instrument: "piano",
      skillFocus: focus,
      count,
      difficultyBand: 1000,
      plan: "mixed",
    });
    const sightShare =
      drills.filter((d) => d.kind === "sight_reading").length / drills.length;
    expect(sightShare).toBeGreaterThanOrEqual(MIN_SIGHT_READING_RATIO);
    // Prove theory would have won without the floor:
    expect(
      scoreDrill(mini.drills[0]!, {
        instrument: "piano",
        skillFocus: focus,
        count,
        difficultyBand: 1000,
      }),
    ).toBeGreaterThan(
      scoreDrill(mini.drills[4]!, {
        instrument: "piano",
        skillFocus: focus,
        count,
        difficultyBand: 1000,
      }),
    );
  });

  it("shrinks thin mixed pools instead of dipping below 60% sight", () => {
    const focus = [asSkillId("theory.intervals.m3")];
    const thin: ContentPack = {
      contentVersion: "thin",
      lessons: [],
      drills: [
        ...Array.from({ length: 4 }, (_, i) => ({
          drillId: `t-${i}`,
          skillIds: focus,
          instrument: "piano" as const,
          kind: "theory" as const,
          targetElo: 1000,
          prompt: "theory",
          notation: {
            clef: "treble" as const,
            keySignature: 0,
            timeSignature: { numerator: 4, denominator: 4 },
            events: [{ pitchMidi: 60, durationBeats: 4, startBeat: 0 }],
          },
          expected: { kind: "interval" as const, semitones: 3 },
        })),
        ...Array.from({ length: 2 }, (_, i) => ({
          drillId: `s-${i}`,
          skillIds: [asSkillId("sight.pitch.treble.steps")],
          instrument: "piano" as const,
          kind: "sight_reading" as const,
          targetElo: 1000,
          prompt: "sight",
          notation: {
            clef: "treble" as const,
            keySignature: 0,
            timeSignature: { numerator: 4, denominator: 4 },
            events: [{ pitchMidi: 60, durationBeats: 4, startBeat: 0 }],
          },
          expected: { kind: "pitch_sequence" as const, pitchesMidi: [60] },
        })),
      ],
    };
    const drills = new InMemoryContentCatalog(thin).pickDrills({
      instrument: "piano",
      skillFocus: focus,
      count: 6,
      difficultyBand: 1000,
      plan: "mixed",
    });
    expect(drills.length).toBeLessThan(6);
    expect(drills.length).toBeGreaterThan(0);
    const sightShare =
      drills.filter((d) => d.kind === "sight_reading").length / drills.length;
    expect(sightShare).toBeGreaterThanOrEqual(MIN_SIGHT_READING_RATIO);
  });

  it("lets elo distance beat a single skill overlap when far below target", () => {
    const focus = [asSkillId("sight.pitch.treble.leaps")];
    const hardMatch = {
      drillId: "hard-match",
      skillIds: focus,
      instrument: "piano" as const,
      kind: "sight_reading" as const,
      targetElo: 1200,
      prompt: "hard",
      notation: {
        clef: "treble" as const,
        keySignature: 0,
        timeSignature: { numerator: 4, denominator: 4 },
        events: [{ pitchMidi: 60, durationBeats: 4, startBeat: 0 }],
      },
      expected: { kind: "pitch_sequence" as const, pitchesMidi: [60] },
    };
    const easyOther = {
      drillId: "easy-other",
      skillIds: [asSkillId("sight.pitch.treble.steps")],
      instrument: "piano" as const,
      kind: "sight_reading" as const,
      targetElo: 900,
      prompt: "easy",
      notation: {
        clef: "treble" as const,
        keySignature: 0,
        timeSignature: { numerator: 4, denominator: 4 },
        events: [{ pitchMidi: 62, durationBeats: 4, startBeat: 0 }],
      },
      expected: { kind: "pitch_sequence" as const, pitchesMidi: [62] },
    };
    const query = {
      instrument: "piano" as const,
      skillFocus: focus,
      count: 1,
      difficultyBand: 700,
    };
    // Far outside the soft band, distance must beat a lone skill match.
    expect(scoreDrill(easyOther, query)).toBeGreaterThan(
      scoreDrill(hardMatch, query),
    );
    expect(OVERLAP_SCORE_WEIGHT).toBeLessThan(200);

    const cat = new InMemoryContentCatalog({
      contentVersion: "t",
      lessons: [],
      drills: [hardMatch, easyOther],
    });
    const picked = cat.pickDrills({ ...query, plan: "sight_reading" });
    expect(picked[0]?.drillId).toBe("easy-other");
  });

  it("restricts to theory drills for theory plans", () => {
    const drills = catalog.pickDrills({
      instrument: "piano",
      skillFocus: [asSkillId("theory.intervals.M3")],
      count: 3,
      difficultyBand: 1000,
      plan: "theory",
    });
    expect(drills.length).toBeGreaterThan(0);
    expect(drills.every((d) => d.kind === "theory")).toBe(true);
  });

  it("deep-clones drills so callers cannot mutate the pack", () => {
    const a = catalog.getDrill("sr-piano-01")!;
    expect(a.expected.kind).toBe("pitch_sequence");
    if (a.expected.kind !== "pitch_sequence") {
      return;
    }
    a.expected.pitchesMidi.push(127);
    const b = catalog.getDrill("sr-piano-01")!;
    expect(b.expected.kind).toBe("pitch_sequence");
    if (b.expected.kind === "pitch_sequence") {
      expect(b.expected.pitchesMidi).not.toContain(127);
    }
    const reloaded = loadContentPackV1().drills.find(
      (d) => d.drillId === "sr-piano-01",
    )!;
    expect(reloaded.expected.kind).toBe("pitch_sequence");
    if (reloaded.expected.kind === "pitch_sequence") {
      expect(reloaded.expected.pitchesMidi).not.toContain(127);
    }
  });
});
