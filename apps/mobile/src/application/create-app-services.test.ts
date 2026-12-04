import { describe, expect, it } from "vitest";
import { createAppServices } from "./create-app-services";

describe("createAppServices", () => {
  it("runs a piano sight-reading loop that updates the ledger on end", async () => {
    let now = Date.parse("2026-04-04T12:00:00.000Z");
    const { engine, ledger } = createAppServices({
      today: "2026-04-04",
      defaultDrillCount: 2,
      now: () => new Date(now),
    });

    expect(ledger.today().completedMinutes).toBe(0);

    const session = await engine.startSession({
      instrument: "piano",
      mode: "sight_reading",
      minutes: 2,
    });
    expect(session.planned.length).toBeGreaterThan(0);

    const drill = session.planned[0]!;
    const expected =
      drill.expected.kind === "pitch_sequence"
        ? drill.expected.pitchesMidi
        : [60];

    now += 30_000;
    await engine.submitAttempt({
      drillId: drill.drillId,
      result: "hit",
      raw: {
        kind: "midi",
        notes: expected.map((pitchMidi, i) => ({
          pitchMidi,
          atMs: i * 100,
        })),
      },
    });

    const after = engine.current();
    expect(after?.attempts[0]?.result).toBe("hit");

    while (
      engine.current() &&
      engine.current()!.index < engine.current()!.planned.length
    ) {
      const cur = engine.current()!;
      const d = cur.planned[cur.index]!;
      await engine.submitAttempt({
        drillId: d.drillId,
        result: "miss",
        raw: { kind: "manual", choice: "miss" },
      });
    }

    now += 30_000;
    await engine.endSession();
    expect(engine.current()).toBeNull();
    expect(ledger.today().completedMinutes).toBeCloseTo(1, 5);
  });
});
