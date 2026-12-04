import { describe, expect, it } from "vitest";
import { DEFAULT_ELO, asSkillId } from "../domain";
import type { PracticeEvent } from "../domain";
import {
  InMemoryContentCatalog,
  InMemoryLearnerProfile,
  loadContentPackV1,
} from "../adapters";
import { InMemoryPracticeEngine } from "./practice-engine";

function createEngine(instrument: "piano" | "voice" = "piano") {
  const events: PracticeEvent[] = [];
  let clock = Date.parse("2026-12-04T15:00:00.000Z");
  const learner = new InMemoryLearnerProfile({ instrument });
  const catalog = new InMemoryContentCatalog(loadContentPackV1());
  const engine = new InMemoryPracticeEngine(learner, catalog, {
    defaultDrillCount: 5,
    now: () => new Date(clock),
    onEvent: (e) => events.push(e),
  });
  return {
    engine,
    learner,
    events,
    advance(ms: number) {
      clock += ms;
    },
  };
}

describe("InMemoryPracticeEngine", () => {
  it("starts a sight_reading session with adaptive drills", async () => {
    const { engine, events } = createEngine("piano");
    const session = await engine.startSession({
      instrument: "piano",
      mode: "sight_reading",
      minutes: 5,
    });
    expect(session.planned.length).toBe(5);
    expect(session.planned.every((d) => d.instrument === "piano")).toBe(true);
    expect(
      session.planned.every((d) =>
        d.skillIds.some((id) => String(id).startsWith("sight.")),
      ),
    ).toBe(true);
    expect(session.index).toBe(0);
    expect(engine.current()?.sessionId).toBe(session.sessionId);
    expect(events[0]?.type).toBe("session_started");
  });

  it("starts a theory session with theory drills", async () => {
    const { engine } = createEngine("piano");
    const session = await engine.startSession({
      instrument: "piano",
      mode: "theory",
      minutes: 3,
    });
    expect(session.planned.length).toBe(3);
    expect(
      session.planned.every((d) =>
        d.skillIds.every((id) => String(id).startsWith("theory.")),
      ),
    ).toBe(true);
  });

  it("submitAttempt advances index and updates learner elo", async () => {
    const { engine, learner, events, advance } = createEngine("voice");
    const session = await engine.startSession({
      instrument: "voice",
      mode: "sight_reading",
      minutes: 4,
    });
    const drill = session.planned[0]!;
    advance(30_000);
    const after = await engine.submitAttempt({
      drillId: drill.drillId,
      result: "hit",
      latencyMs: 1200,
      raw: { kind: "manual", choice: "hit" },
    });
    expect(after.index).toBe(1);
    expect(after.attempts).toHaveLength(1);
    expect(events.some((e) => e.type === "attempt_recorded")).toBe(true);

    const skillId = drill.skillIds[0]!;
    const est = learner.get().estimates.find((e) => e.skillId === skillId);
    expect(est?.elo).toBeGreaterThan(DEFAULT_ELO);
  });

  it("rejects attempts that do not match the current drill", async () => {
    const { engine } = createEngine();
    await engine.startSession({
      instrument: "piano",
      mode: "sight_reading",
      minutes: 2,
    });
    await expect(
      engine.submitAttempt({ drillId: "nope", result: "miss" }),
    ).rejects.toThrow(/does not match/);
  });

  it("endSession clears current and emits session_completed", async () => {
    const { engine, events, advance } = createEngine();
    const started = await engine.startSession({
      instrument: "piano",
      mode: "sight_reading",
      minutes: 2,
    });
    advance(120_000);
    await engine.submitAttempt({
      drillId: started.planned[0]!.drillId,
      result: "partial",
    });
    advance(60_000);
    const ended = await engine.endSession();
    expect(ended.sessionId).toBe(started.sessionId);
    expect(engine.current()).toBeNull();
    const completed = events.find((e) => e.type === "session_completed");
    expect(completed?.type).toBe("session_completed");
    if (completed?.type === "session_completed") {
      expect(completed.minutes).toBeGreaterThanOrEqual(1);
    }
  });

  it("refuses a second startSession while one is active", async () => {
    const { engine } = createEngine();
    await engine.startSession({
      instrument: "piano",
      mode: "theory",
      minutes: 2,
    });
    await expect(
      engine.startSession({
        instrument: "piano",
        mode: "sight_reading",
        minutes: 2,
      }),
    ).rejects.toThrow(/already active/);
  });

  it("adapts difficulty toward weaker skills across sessions", async () => {
    const leaps = asSkillId("sight.pitch.treble.leaps");
    const learner = new InMemoryLearnerProfile({
      instrument: "piano",
      estimates: [
        {
          skillId: leaps,
          elo: 850,
          samples: 6,
          updatedAt: "2026-12-04T12:00:00.000Z" as never,
        },
        {
          skillId: asSkillId("sight.pitch.treble.steps"),
          elo: 1250,
          samples: 12,
          updatedAt: "2026-12-04T12:00:00.000Z" as never,
        },
      ],
    });
    const catalog = new InMemoryContentCatalog(loadContentPackV1());
    const engine = new InMemoryPracticeEngine(learner, catalog, {
      defaultDrillCount: 6,
    });
    const session = await engine.startSession({
      instrument: "piano",
      mode: "sight_reading",
      minutes: 6,
    });
    const leapDrills = session.planned.filter((d) =>
      d.skillIds.some((id) => String(id) === "sight.pitch.treble.leaps"),
    );
    expect(leapDrills.length).toBeGreaterThan(0);
  });
});
