import { describe, expect, it } from "vitest";
import {
  DEFAULT_DAILY_GOAL_MINUTES,
  DEFAULT_ELO,
  asSkillId,
  expectedScore,
  updateElo,
  emptyEstimate,
} from "../domain";
import type { Attempt, DrillSpec } from "../domain";
import { InMemoryLearnerProfile } from "./in-memory-learner-profile";

function makeDrill(
  drillId: string,
  targetElo: number,
  skill = "sight.pitch.treble.steps",
): DrillSpec {
  return {
    drillId,
    skillIds: [asSkillId(skill)],
    instrument: "piano",
    targetElo,
    kind: "sight_reading",
    prompt: "test",
    notation: {
      clef: "treble",
      keySignature: 0,
      timeSignature: { numerator: 4, denominator: 4 },
      events: [{ pitchMidi: 60, durationBeats: 1, startBeat: 0 }],
    },
    expected: { kind: "pitch_sequence", pitchesMidi: [60] },
  };
}

describe("InMemoryLearnerProfile", () => {
  it("defaults to device-local piano learner with 15-minute goal", () => {
    const profile = new InMemoryLearnerProfile();
    const snap = profile.get();
    expect(snap.instrument).toBe("piano");
    expect(snap.dailyGoalMinutes).toBe(DEFAULT_DAILY_GOAL_MINUTES);
    expect(snap.estimates).toEqual([]);
  });

  it("uses drill targetElo as opponentElo when applying attempts", () => {
    const skill = asSkillId("sight.pitch.treble.steps");
    const profile = new InMemoryLearnerProfile({
      estimates: [emptyEstimate(skill, "2026-12-04T12:00:00.000Z")],
    });
    const easy = makeDrill("easy", 950);
    const hard = makeDrill("hard", 1200);
    profile.registerDrills([easy, hard]);

    const hitEasy: Attempt = {
      drillId: "easy",
      at: "2026-12-04T12:00:00.000Z" as Attempt["at"],
      result: "hit",
    };
    const afterEasy = profile.applyAttempts([hitEasy]);
    const easyElo = afterEasy.estimates.find((e) => e.skillId === skill)!.elo;

    const profileHard = new InMemoryLearnerProfile({
      estimates: [emptyEstimate(skill, "2026-12-04T12:00:00.000Z")],
    });
    profileHard.registerDrills([easy, hard]);
    const afterHard = profileHard.applyAttempts([
      {
        drillId: "hard",
        at: "2026-12-04T12:00:00.000Z" as Attempt["at"],
        result: "hit",
      },
    ]);
    const hardElo = afterHard.estimates.find((e) => e.skillId === skill)!.elo;

    const expectedEasy = updateElo(emptyEstimate(skill), "hit", {
      opponentElo: 950,
      at: "2026-12-04T12:00:00.000Z",
    }).elo;
    const expectedHard = updateElo(emptyEstimate(skill), "hit", {
      opponentElo: 1200,
      at: "2026-12-04T12:00:00.000Z",
    }).elo;

    expect(easyElo).toBe(expectedEasy);
    expect(hardElo).toBe(expectedHard);
    expect(hardElo - DEFAULT_ELO).toBeGreaterThan(easyElo - DEFAULT_ELO);
    // Sanity: logistic expects a smaller win vs a harder opponent.
    expect(expectedScore(DEFAULT_ELO, 1200)).toBeLessThan(
      expectedScore(DEFAULT_ELO, 950),
    );
  });

  it("setInstrument updates the snapshot", () => {
    const profile = new InMemoryLearnerProfile({ instrument: "piano" });
    profile.setInstrument("voice");
    expect(profile.get().instrument).toBe("voice");
  });
});
