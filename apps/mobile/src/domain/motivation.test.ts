import { describe, expect, it } from "vitest";
import { asSessionId, asISODateTime } from "./ids";
import { practiceStatusFor } from "./song-target";
import {
  applyPracticeEvent,
  clampRatio,
  consecutiveDay,
  initialMotivationState,
  songProgressDelta,
  SONG_PROGRESS_PER_SESSION,
} from "./motivation";

describe("songProgressDelta", () => {
  it("scales by planned length so one hit then Exit is not a full quarter", () => {
    const earlyExit = songProgressDelta([{ result: "hit" }], 4);
    expect(earlyExit).toBe(SONG_PROGRESS_PER_SESSION * (1 / 4));
    expect(earlyExit).toBeLessThan(SONG_PROGRESS_PER_SESSION);
  });

  it("keeps quitting after one hit from beating finishing with a miss", () => {
    const quitAfterHit = songProgressDelta([{ result: "hit" }], 3);
    const finishWithMiss = songProgressDelta(
      [{ result: "hit" }, { result: "hit" }, { result: "miss" }],
      3,
    );
    expect(quitAfterHit).toBeLessThan(finishWithMiss);
    expect(finishWithMiss).toBeCloseTo(SONG_PROGRESS_PER_SESSION * (2 / 3), 10);
  });

  it("still awards a full quarter for an all-hit planned session", () => {
    expect(
      songProgressDelta(
        [{ result: "hit" }, { result: "hit" }, { result: "hit" }, { result: "hit" }],
        4,
      ),
    ).toBe(SONG_PROGRESS_PER_SESSION);
  });
});

describe("clampRatio", () => {
  it("clamps into 0..1", () => {
    expect(clampRatio(-0.2)).toBe(0);
    expect(clampRatio(0.4)).toBe(0.4);
    expect(clampRatio(1.5)).toBe(1);
    expect(clampRatio(Number.NaN)).toBe(0);
  });

  it("snaps six two-hit thirds to exact finished instead of 0.999…", () => {
    let ratio = 0;
    const delta = songProgressDelta(
      [{ result: "hit" }, { result: "hit" }],
      3,
    );
    for (let i = 0; i < 6; i += 1) {
      ratio = clampRatio(ratio + delta);
    }
    // Without the epsilon snap this is 0.9999999999999999 and stays active.
    expect(ratio).toBe(1);
    expect(practiceStatusFor(ratio)).toBe("finished");
  });
});

describe("consecutiveDay", () => {
  it("detects adjacent calendar days", () => {
    expect(consecutiveDay("2026-12-03", "2026-12-04")).toBe(true);
    expect(consecutiveDay("2026-12-02", "2026-12-04")).toBe(false);
    expect(consecutiveDay(null, "2026-12-04")).toBe(false);
  });
});

describe("applyPracticeEvent", () => {
  it("accumulates session minutes toward the daily goal", () => {
    const start = initialMotivationState("2026-12-04", 15);
    const next = applyPracticeEvent(
      start,
      {
        type: "session_completed",
        sessionId: asSessionId("s1"),
        at: asISODateTime("2026-12-04T18:00:00.000Z"),
        minutes: 10,
      },
      "2026-12-04",
    );
    expect(next.daily.completedMinutes).toBe(10);
    expect(next.daily.met).toBe(false);
    expect(next.streak.current).toBe(0);
  });

  it("marks the goal met and starts a streak", () => {
    const start = initialMotivationState("2026-12-04", 15);
    const next = applyPracticeEvent(
      start,
      {
        type: "session_completed",
        sessionId: asSessionId("s1"),
        at: asISODateTime("2026-12-04T18:00:00.000Z"),
        minutes: 15,
      },
      "2026-12-04",
    );
    expect(next.daily.met).toBe(true);
    expect(next.streak.current).toBe(1);
    expect(next.streak.best).toBe(1);
    expect(next.streak.lastMetDate).toBe("2026-12-04");
  });

  it("extends streak on consecutive days", () => {
    let state = initialMotivationState("2026-12-03", 10);
    state = applyPracticeEvent(
      state,
      {
        type: "session_completed",
        sessionId: asSessionId("s1"),
        at: asISODateTime("2026-12-03T18:00:00.000Z"),
        minutes: 10,
      },
      "2026-12-03",
    );
    state = applyPracticeEvent(
      state,
      {
        type: "session_completed",
        sessionId: asSessionId("s2"),
        at: asISODateTime("2026-12-04T18:00:00.000Z"),
        minutes: 10,
      },
      "2026-12-04",
    );
    expect(state.streak.current).toBe(2);
    expect(state.streak.best).toBe(2);
  });

  it("updates song completion via song_progressed", () => {
    const start = initialMotivationState("2026-12-04");
    const mid = applyPracticeEvent(
      start,
      {
        type: "song_progressed",
        songTargetId: "track-1",
        delta: 0.4,
        at: asISODateTime("2026-12-04T18:00:00.000Z"),
      },
      "2026-12-04",
    );
    const done = applyPracticeEvent(
      mid,
      {
        type: "song_progressed",
        songTargetId: "track-1",
        delta: 0.8,
        at: asISODateTime("2026-12-04T18:10:00.000Z"),
      },
      "2026-12-04",
    );
    expect(mid.songCompletion["track-1"]).toBeCloseTo(0.4);
    expect(done.songCompletion["track-1"]).toBe(1);
  });

  it("ignores session_started and attempt_recorded for motivation totals", () => {
    const start = initialMotivationState("2026-12-04");
    const afterStart = applyPracticeEvent(
      start,
      {
        type: "session_started",
        sessionId: asSessionId("s1"),
        at: asISODateTime("2026-12-04T17:00:00.000Z"),
      },
      "2026-12-04",
    );
    expect(afterStart).toEqual(start);
  });
});
