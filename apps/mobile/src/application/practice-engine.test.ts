import { describe, expect, it } from "vitest";
import {
  DEFAULT_ELO,
  applyPracticeEvent,
  asSkillId,
  initialMotivationState,
  updateElo,
  emptyEstimate,
  type PracticeEvent,
} from "../domain";
import type { ContentCatalog, LearnerProfile } from "../ports";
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
    catalog,
    events,
    advance(ms: number) {
      clock += ms;
    },
  };
}

describe("InMemoryPracticeEngine", () => {
  it("accepts ContentCatalog + LearnerProfile port types", () => {
    const learner: LearnerProfile = new InMemoryLearnerProfile();
    const catalog: ContentCatalog = new InMemoryContentCatalog(
      loadContentPackV1(),
    );
    const engine = new InMemoryPracticeEngine(learner, catalog);
    expect(engine.current()).toBeNull();
  });

  it("starts a sight_reading session with adaptive drills", async () => {
    const { engine, events } = createEngine("piano");
    const session = await engine.startSession({
      instrument: "piano",
      mode: "sight_reading",
      minutes: 5,
    });
    expect(session.planned.length).toBe(5);
    expect(session.planned.every((d) => d.instrument === "piano")).toBe(true);
    expect(session.planned.every((d) => d.kind === "sight_reading")).toBe(true);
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
    expect(session.planned.every((d) => d.kind === "theory")).toBe(true);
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
    const expected = updateElo(emptyEstimate(skillId), "hit", {
      opponentElo: drill.targetElo,
    }).elo;
    expect(est?.elo).toBe(expected);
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
      // 180s elapsed → exactly 3 real minutes (no 1-minute floor).
      expect(completed.minutes).toBe(3);
    }
  });

  it("credits fractional elapsed minutes without a 1-minute floor", async () => {
    const { engine, events, advance } = createEngine();
    const started = await engine.startSession({
      instrument: "piano",
      mode: "sight_reading",
      minutes: 2,
    });
    advance(10_000);
    await engine.submitAttempt({
      drillId: started.planned[0]!.drillId,
      result: "hit",
    });
    advance(5_000);
    await engine.endSession();
    const completed = events.find((e) => e.type === "session_completed");
    expect(completed?.type).toBe("session_completed");
    if (completed?.type === "session_completed") {
      expect(completed.minutes).toBeCloseTo(15 / 60, 5);
      expect(completed.minutes).toBeLessThan(1);
    }
  });

  it("credits 0 minutes for empty sessions so daily goals stay unmet", async () => {
    const events: PracticeEvent[] = [];
    const learner = new InMemoryLearnerProfile();
    const catalog = new InMemoryContentCatalog(loadContentPackV1());
    const engine = new InMemoryPracticeEngine(learner, catalog, {
      now: () => new Date("2026-12-04T15:00:00.000Z"),
      onEvent: (e) => events.push(e),
    });
    await engine.startSession({
      instrument: "piano",
      mode: "sight_reading",
      minutes: 2,
    });
    await engine.endSession();
    const completed = events.find((e) => e.type === "session_completed");
    expect(completed?.type).toBe("session_completed");
    if (completed?.type !== "session_completed") {
      return;
    }
    expect(completed.minutes).toBe(0);

    let motivation = initialMotivationState("2026-12-04", 15);
    for (let i = 0; i < 15; i += 1) {
      motivation = applyPracticeEvent(
        motivation,
        {
          type: "session_completed",
          sessionId: completed.sessionId,
          at: completed.at,
          minutes: 0,
        },
        "2026-12-04",
      );
    }
    expect(motivation.daily.completedMinutes).toBe(0);
    expect(motivation.daily.met).toBe(false);
    expect(motivation.streak.current).toBe(0);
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
          elo: 1100,
          samples: 6,
          updatedAt: "2026-12-04T12:00:00.000Z" as never,
        },
        {
          skillId: asSkillId("sight.pitch.treble.steps"),
          elo: 1300,
          samples: 12,
          updatedAt: "2026-12-04T12:00:00.000Z" as never,
        },
      ],
    });
    const catalog = new InMemoryContentCatalog(loadContentPackV1());
    // Limit known skills so leaps is the clear weak focus near leap drill targets.
    const engine = new InMemoryPracticeEngine(learner, catalog, {
      defaultDrillCount: 4,
      knownSkills: [leaps, asSkillId("sight.pitch.treble.steps")],
    });
    const session = await engine.startSession({
      instrument: "piano",
      mode: "sight_reading",
      minutes: 4,
    });
    const leapDrills = session.planned.filter((d) =>
      d.skillIds.some((id) => String(id) === "sight.pitch.treble.leaps"),
    );
    expect(leapDrills.length).toBeGreaterThan(0);
  });

  it("eases planned difficulty after a miss streak vs a hit streak", async () => {
    const catalog = new InMemoryContentCatalog(loadContentPackV1());
    const sightSkills = [
      asSkillId("sight.pitch.treble.steps"),
      asSkillId("sight.pitch.treble.skips"),
      asSkillId("sight.pitch.treble.leaps"),
      asSkillId("sight.rhythm.quarters"),
      asSkillId("sight.rhythm.eighths"),
      asSkillId("sight.pitch.treble.piano.range"),
    ];
    const highEstimates = sightSkills.map((skillId) => ({
      skillId,
      elo: 1200,
      samples: 8,
      updatedAt: "2026-12-04T12:00:00.000Z" as never,
    }));

    async function runStreak(result: "hit" | "miss"): Promise<number> {
      const learner = new InMemoryLearnerProfile({
        instrument: "piano",
        estimates: highEstimates.map((e) => ({ ...e })),
      });
      let clock = Date.parse("2026-12-04T15:00:00.000Z");
      let lastAvg = 0;
      for (let sessionNo = 0; sessionNo < 4; sessionNo += 1) {
        const engine = new InMemoryPracticeEngine(learner, catalog, {
          defaultDrillCount: 5,
          knownSkills: sightSkills,
          now: () => new Date(clock),
        });
        const session = await engine.startSession({
          instrument: "piano",
          mode: "sight_reading",
          minutes: 5,
        });
        lastAvg =
          session.planned.reduce((sum, d) => sum + d.targetElo, 0) /
          session.planned.length;
        for (const drill of session.planned) {
          clock += 1_000;
          await engine.submitAttempt({ drillId: drill.drillId, result });
        }
        clock += 1_000;
        await engine.endSession();
      }
      return lastAvg;
    }

    const afterMisses = await runStreak("miss");
    const afterHits = await runStreak("hit");
    expect(afterMisses).toBeLessThan(afterHits);
    expect(afterHits - afterMisses).toBeGreaterThan(25);
  });

  it("clears the session before onEvent so a throwing ledger cannot double-complete", async () => {
    const events: PracticeEvent[] = [];
    let failOnce = true;
    const learner = new InMemoryLearnerProfile({ instrument: "piano" });
    const catalog = new InMemoryContentCatalog(loadContentPackV1());
    const engine = new InMemoryPracticeEngine(learner, catalog, {
      now: () => new Date("2026-12-04T15:00:00.000Z"),
      onEvent: (e) => {
        events.push(e);
        if (e.type === "session_completed" && failOnce) {
          failOnce = false;
          throw new Error("ledger write failed");
        }
      },
    });
    await engine.startSession({
      instrument: "piano",
      mode: "sight_reading",
      minutes: 2,
    });
    await expect(engine.endSession()).rejects.toThrow(/ledger write failed/);
    expect(engine.current()).toBeNull();
    expect(events.filter((e) => e.type === "session_completed")).toHaveLength(1);
    await expect(engine.endSession()).rejects.toThrow(/No active practice session/);
    expect(events.filter((e) => e.type === "session_completed")).toHaveLength(1);
  });

  it("does not leak instrument changes when startSession fails", async () => {
    const learner = new InMemoryLearnerProfile({ instrument: "piano" });
    const emptyCatalog = new InMemoryContentCatalog({
      contentVersion: "empty",
      lessons: [],
      drills: [],
    });
    const engine = new InMemoryPracticeEngine(learner, emptyCatalog);
    await expect(
      engine.startSession({
        instrument: "voice",
        mode: "sight_reading",
        minutes: 2,
      }),
    ).rejects.toThrow(/No drills available/);
    expect(learner.get().instrument).toBe("piano");
  });

  it("grades from raw when scoreAnswer can evaluate it", async () => {
    const { engine, learner, advance } = createEngine("piano");
    const session = await engine.startSession({
      instrument: "piano",
      mode: "sight_reading",
      minutes: 2,
    });
    const drill = session.planned[0]!;
    advance(1_000);
    const after = await engine.submitAttempt({
      drillId: drill.drillId,
      result: "hit",
      raw: { kind: "manual", choice: "miss" },
    });
    expect(after.attempts[0]?.result).toBe("miss");
    const skillId = drill.skillIds[0]!;
    const est = learner.get().estimates.find((e) => e.skillId === skillId);
    expect(est?.elo).toBeLessThan(DEFAULT_ELO);
  });

  it("rejects bogus minutes and song_linked without a song", async () => {
    const { engine } = createEngine();
    await expect(
      engine.startSession({
        instrument: "piano",
        mode: "sight_reading",
        minutes: 0,
      }),
    ).rejects.toThrow(/minutes/);
    await expect(
      engine.startSession({
        instrument: "piano",
        mode: "sight_reading",
        minutes: Number.NaN,
      }),
    ).rejects.toThrow(/minutes/);
    await expect(
      engine.startSession({
        instrument: "piano",
        mode: "song_linked",
      }),
    ).rejects.toThrow(/songTargetId/);
    await expect(
      engine.startSession({
        instrument: "piano",
        mode: "sight_reading",
        songTargetId: "",
      }),
    ).rejects.toThrow(/songTargetId/);
    expect(engine.current()).toBeNull();
  });

  it("keeps sight share for song_linked mixed plans when theory skills are weaker", async () => {
    const sight = asSkillId("sight.pitch.treble.steps");
    const theory = asSkillId("theory.intervals.m3");
    const learner = new InMemoryLearnerProfile({
      instrument: "piano",
      estimates: [
        {
          skillId: theory,
          elo: 800,
          samples: 10,
          updatedAt: "2026-12-04T12:00:00.000Z" as never,
        },
        {
          skillId: sight,
          elo: 1200,
          samples: 10,
          updatedAt: "2026-12-04T12:00:00.000Z" as never,
        },
      ],
    });
    const catalog = new InMemoryContentCatalog(loadContentPackV1());
    const engine = new InMemoryPracticeEngine(learner, catalog, {
      defaultDrillCount: 5,
      knownSkills: [
        sight,
        theory,
        asSkillId("sight.pitch.treble.skips"),
        asSkillId("theory.intervals.M3"),
      ],
    });
    const session = await engine.startSession({
      instrument: "piano",
      mode: "song_linked",
      songTargetId: "track-1",
      minutes: 5,
    });
    const sightShare =
      session.planned.filter((d) => d.kind === "sight_reading").length /
      session.planned.length;
    expect(sightShare).toBeGreaterThanOrEqual(0.6);
  });

  async function playSongSession(
    results: ("hit" | "miss" | "partial")[],
    songTargetId: string | null = "track-1",
  ) {
    const { engine, events, advance } = createEngine("voice");
    const session = await engine.startSession({
      instrument: "voice",
      mode: songTargetId ? "song_linked" : "sight_reading",
      songTargetId: songTargetId ?? undefined,
      minutes: results.length || 1,
    });
    for (const result of results) {
      const current = engine.current()!;
      await engine.submitAttempt({
        drillId: current.planned[current.index]!.drillId,
        result,
      });
    }
    advance(60_000);
    await engine.endSession();
    expect(session.planned.length).toBeGreaterThanOrEqual(results.length);
    return events;
  }

  it("moves a linked song a quarter of the way after an all-hit session", async () => {
    const events = await playSongSession(["hit", "hit", "hit"]);

    const progressed = events.filter((e) => e.type === "song_progressed");
    expect(progressed).toEqual([
      expect.objectContaining({ songTargetId: "track-1", delta: 0.25 }),
    ]);
    expect(events.at(-1)?.type).toBe("song_progressed");
  });

  it("scales song progress by accuracy, with partials counting half", async () => {
    const events = await playSongSession(["hit", "partial", "miss", "miss"]);

    const progressed = events.find((e) => e.type === "song_progressed");
    expect(progressed).toMatchObject({ delta: 0.25 * (1.5 / 4) });
  });

  it("credits early Exit against the planned length, not answered count alone", async () => {
    const { engine, events } = createEngine("voice");
    await engine.startSession({
      instrument: "voice",
      mode: "song_linked",
      songTargetId: "track-1",
      minutes: 4,
    });
    const planned = engine.current()!.planned.length;
    expect(planned).toBe(4);
    await engine.submitAttempt({
      drillId: engine.current()!.planned[0]!.drillId,
      result: "hit",
    });
    await engine.endSession();

    const progressed = events.find((e) => e.type === "song_progressed");
    expect(progressed).toMatchObject({ delta: 0.25 * (1 / planned) });
    expect(progressed).not.toMatchObject({ delta: 0.25 });
  });

  it("pays less for quitting after one hit than finishing the plan with a miss", async () => {
    async function run(
      results: ("hit" | "miss")[],
      plannedMinutes: number,
    ) {
      const { engine, events, advance } = createEngine("voice");
      await engine.startSession({
        instrument: "voice",
        mode: "song_linked",
        songTargetId: "track-1",
        minutes: plannedMinutes,
      });
      expect(engine.current()!.planned.length).toBe(plannedMinutes);
      for (const result of results) {
        const current = engine.current()!;
        await engine.submitAttempt({
          drillId: current.planned[current.index]!.drillId,
          result,
        });
      }
      advance(60_000);
      await engine.endSession();
      return events.find((e) => e.type === "song_progressed");
    }

    const quitDelta = await run(["hit"], 3);
    const finishDelta = await run(["hit", "hit", "miss"], 3);
    expect(quitDelta).toMatchObject({ type: "song_progressed", delta: 0.25 / 3 });
    expect(finishDelta).toMatchObject({
      type: "song_progressed",
      delta: 0.25 * (2 / 3),
    });
    if (
      quitDelta?.type === "song_progressed" &&
      finishDelta?.type === "song_progressed"
    ) {
      expect(quitDelta.delta).toBeLessThan(finishDelta.delta);
    }
  });

  it("emits no song progress without a linked song or without attempts", async () => {
    const unlinked = await playSongSession(["hit"], null);
    const empty = await playSongSession([]);

    expect(unlinked.some((e) => e.type === "song_progressed")).toBe(false);
    expect(empty.some((e) => e.type === "song_progressed")).toBe(false);
  });

  it("deep-clones and freezes session snapshots so callers cannot corrupt the catalog", async () => {
    const { engine, catalog } = createEngine();
    const session = await engine.startSession({
      instrument: "piano",
      mode: "sight_reading",
      minutes: 2,
    });
    const current = engine.current()!;
    const first = current.planned[0]!;
    expect(Object.isFrozen(first)).toBe(true);
    expect(first.expected.kind).toBe("pitch_sequence");
    if (first.expected.kind === "pitch_sequence") {
      const pitches = first.expected.pitchesMidi;
      expect(() => {
        pitches.push(127);
      }).toThrow();
    }
    const fromCatalog = catalog.getDrill(session.planned[0]!.drillId)!;
    expect(fromCatalog.expected.kind).toBe("pitch_sequence");
    if (fromCatalog.expected.kind === "pitch_sequence") {
      expect(fromCatalog.expected.pitchesMidi).not.toContain(127);
    }
  });

  it("isolates emitted attempt_recorded events from the live session", async () => {
    let emitted: PracticeEvent | undefined;
    const learner = new InMemoryLearnerProfile({ instrument: "piano" });
    const catalog = new InMemoryContentCatalog(loadContentPackV1());
    const engine = new InMemoryPracticeEngine(learner, catalog, {
      now: () => new Date("2026-12-04T15:00:00.000Z"),
      onEvent: (e) => {
        emitted = e;
      },
    });
    const session = await engine.startSession({
      instrument: "piano",
      mode: "sight_reading",
      minutes: 2,
    });
    await engine.submitAttempt({
      drillId: session.planned[0]!.drillId,
      result: "miss",
      raw: { kind: "manual", choice: "miss" },
    });

    expect(emitted?.type).toBe("attempt_recorded");
    if (!emitted || emitted.type !== "attempt_recorded") {
      throw new Error("expected attempt_recorded event");
    }
    const recorded = emitted;
    expect(recorded.attempt.result).toBe("miss");
    expect(Object.isFrozen(recorded.attempt)).toBe(true);
    expect(() => {
      (recorded.attempt as { result: string }).result = "hit";
    }).toThrow();

    expect(engine.current()?.attempts[0]?.result).toBe("miss");
    const logged = engine
      .drainedEvents()
      .find((e) => e.type === "attempt_recorded");
    expect(logged?.type).toBe("attempt_recorded");
    if (!logged || logged.type !== "attempt_recorded") {
      throw new Error("expected drained attempt_recorded");
    }
    expect(logged.attempt.result).toBe("miss");
    expect(logged.attempt).not.toBe(recorded.attempt);
  });
});
