import { describe, expect, it } from "vitest";
import { DEFAULT_DAILY_GOAL_MINUTES, DEFAULT_ELO, asSkillId } from "../domain";
import type { Attempt, DrillSpec } from "../domain";
import { InMemoryLearnerProfile } from "./in-memory-learner-profile";

const drill: DrillSpec = {
  drillId: "d1",
  skillIds: [asSkillId("sight.pitch.treble.steps")],
  instrument: "piano",
  prompt: "test",
  notation: {
    clef: "treble",
    keySignature: 0,
    timeSignature: { numerator: 4, denominator: 4 },
    events: [{ pitchMidi: 60, durationBeats: 1, startBeat: 0 }],
  },
  expected: { kind: "pitch_sequence", pitchesMidi: [60] },
};

describe("InMemoryLearnerProfile", () => {
  it("defaults to device-local piano learner with 15-minute goal", () => {
    const profile = new InMemoryLearnerProfile();
    const snap = profile.get();
    expect(snap.instrument).toBe("piano");
    expect(snap.dailyGoalMinutes).toBe(DEFAULT_DAILY_GOAL_MINUTES);
    expect(snap.estimates).toEqual([]);
  });

  it("updates elo via applyAttempts after drills are registered", () => {
    const profile = new InMemoryLearnerProfile();
    profile.registerDrills([drill]);
    const attempt: Attempt = {
      drillId: "d1",
      at: "2026-12-04T12:00:00.000Z" as Attempt["at"],
      result: "hit",
    };
    const next = profile.applyAttempts([attempt]);
    const est = next.estimates.find(
      (e) => e.skillId === asSkillId("sight.pitch.treble.steps"),
    );
    expect(est?.elo).toBeGreaterThan(DEFAULT_ELO);
    expect(est?.samples).toBe(1);
  });

  it("setInstrument updates the snapshot", () => {
    const profile = new InMemoryLearnerProfile({ instrument: "piano" });
    profile.setInstrument("voice");
    expect(profile.get().instrument).toBe("voice");
  });
});
