import { describe, expect, it } from "vitest";
import { asISODateTime, asSessionId } from "../domain";
import { InMemoryMotivationLedger } from "./in-memory-motivation-ledger";

describe("InMemoryMotivationLedger", () => {
  it("exposes the default 15-minute daily goal and zero streak", () => {
    const ledger = new InMemoryMotivationLedger({
      today: "2026-04-04",
    });
    expect(ledger.today()).toMatchObject({
      date: "2026-04-04",
      goalMinutes: 15,
      completedMinutes: 0,
      met: false,
    });
    expect(ledger.streak()).toMatchObject({
      current: 0,
      best: 0,
      lastMetDate: null,
    });
  });

  it("credits session_completed minutes toward the goal and opens a streak when met", () => {
    const ledger = new InMemoryMotivationLedger({ today: "2026-04-04" });
    ledger.apply({
      type: "session_completed",
      sessionId: asSessionId("s1"),
      at: asISODateTime("2026-04-04T12:00:00.000Z"),
      minutes: 15,
    });
    expect(ledger.today().met).toBe(true);
    expect(ledger.today().completedMinutes).toBe(15);
    expect(ledger.streak().current).toBe(1);
    expect(ledger.streak().lastMetDate).toBe("2026-04-04");
  });

  it("ignores attempt_recorded for goal accounting", () => {
    const ledger = new InMemoryMotivationLedger({ today: "2026-04-04" });
    const before = ledger.today();
    ledger.apply({
      type: "attempt_recorded",
      sessionId: asSessionId("s1"),
      attempt: {
        drillId: "d1",
        at: asISODateTime("2026-04-04T12:00:00.000Z"),
        result: "hit",
      },
    });
    expect(ledger.today()).toEqual(before);
  });

  it("breaks the streak after a skipped calendar day", () => {
    let clock = Date.parse("2026-12-01T12:00:00.000Z");
    const ledger = new InMemoryMotivationLedger({
      now: () => new Date(clock),
    });
    ledger.apply({
      type: "session_completed",
      sessionId: asSessionId("s1"),
      at: asISODateTime("2026-12-01T12:00:00.000Z"),
      minutes: 15,
    });
    expect(ledger.streak().current).toBe(1);

    // Skip Dec 2 entirely — land on Dec 3.
    clock = Date.parse("2026-12-03T12:00:00.000Z");
    expect(ledger.today().completedMinutes).toBe(0);
    expect(ledger.today().met).toBe(false);
    expect(ledger.streak().current).toBe(0);
    expect(ledger.streak().best).toBe(1);
  });

  it("starts a fresh streak of 1 after a gap, not 2→1", () => {
    let clock = Date.parse("2026-12-01T12:00:00.000Z");
    const ledger = new InMemoryMotivationLedger({
      now: () => new Date(clock),
    });
    ledger.apply({
      type: "session_completed",
      sessionId: asSessionId("s1"),
      at: asISODateTime("2026-12-01T12:00:00.000Z"),
      minutes: 15,
    });
    clock = Date.parse("2026-12-02T12:00:00.000Z");
    ledger.apply({
      type: "session_completed",
      sessionId: asSessionId("s2"),
      at: asISODateTime("2026-12-02T12:00:00.000Z"),
      minutes: 15,
    });
    expect(ledger.streak().current).toBe(2);

    clock = Date.parse("2026-12-05T12:00:00.000Z");
    expect(ledger.streak().current).toBe(0);

    ledger.apply({
      type: "session_completed",
      sessionId: asSessionId("s3"),
      at: asISODateTime("2026-12-05T12:00:00.000Z"),
      minutes: 15,
    });
    expect(ledger.streak().current).toBe(1);
    expect(ledger.streak().best).toBe(2);
  });

  it("rolls the day inside apply so session_started sees today", () => {
    let clock = Date.parse("2026-12-01T12:00:00.000Z");
    const ledger = new InMemoryMotivationLedger({
      now: () => new Date(clock),
    });
    ledger.apply({
      type: "session_completed",
      sessionId: asSessionId("s1"),
      at: asISODateTime("2026-12-01T12:00:00.000Z"),
      minutes: 5,
    });
    clock = Date.parse("2026-12-02T12:00:00.000Z");
    const after = ledger.apply({
      type: "session_started",
      sessionId: asSessionId("s2"),
      at: asISODateTime("2026-12-02T12:00:00.000Z"),
    });
    expect(after.daily.date).toBe("2026-12-02");
    expect(after.daily.completedMinutes).toBe(0);
  });
});
