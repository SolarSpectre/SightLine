import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  asSessionId,
  asSkillId,
  asUserId,
  type LearnerSnapshot,
  type MotivationState,
  type PracticeEvent,
} from "../../domain";
import type { SyncTransport } from "../../ports";
import {
  isCalendarDate,
  isISODateTime,
  matchesCacheSchema,
} from "./persisted-shapes";
import { InMemorySyncTransport } from "./in-memory-sync-transport";
import { StorageSyncStore } from "./storage-sync-store";
import {
  STORAGE_KINDS,
  at,
  attemptRecorded,
  sessionStarted,
  type StorageFixture,
} from "./test-support";

const learnerProfile: LearnerSnapshot = {
  userId: asUserId("local-user"),
  instrument: "piano",
  dailyGoalMinutes: 15,
  estimates: [
    {
      skillId: asSkillId("sight.pitch.treble.steps"),
      elo: 1000,
      samples: 1,
      updatedAt: at(1),
    },
  ],
};

const goodMotivation: MotivationState = {
  daily: {
    date: "2026-12-04",
    goalMinutes: 15,
    completedMinutes: 0,
    met: false,
  },
  streak: { current: 5, best: 5, lastMetDate: "2026-12-03" },
  songCompletion: { track: 0.5 },
};

describe.each(STORAGE_KINDS.filter((k) => k.available))(
  "review boundary fixes ($name)",
  (kind) => {
    let fixture: StorageFixture;

    beforeEach(() => {
      fixture = kind.create();
    });

    afterEach(() => {
      fixture.cleanup();
    });

    function launch(transport: SyncTransport = new InMemorySyncTransport()) {
      const corrupt: unknown[] = [];
      const storage = fixture.reopen();
      const store = new StorageSyncStore({
        storage,
        transport,
        onCorrupt: (record) => corrupt.push(record),
      });
      return { storage, store, corrupt, transport };
    }

    it.each([
      ["Number.NaN", Number.NaN],
      ["Infinity", Number.POSITIVE_INFINITY],
      ["Invalid Date", new Date("not-a-date")],
      ["{ toJSON: () => null }", { toJSON: () => null }],
    ] as const)(
      "cacheSet refuses %s and keeps the prior learnerProfile",
      (_label, bad) => {
        const { store, corrupt } = launch();
        store.cacheSet("learnerProfile", learnerProfile);

        expect(() => store.cacheSet("learnerProfile", bad as never)).toThrow(
          TypeError,
        );
        expect(store.cacheGet("learnerProfile")).toEqual(learnerProfile);
        expect(corrupt).toEqual([]);
      },
    );

    it("enqueue refuses an attempt with NaN latencyMs before it can quarantine", async () => {
      const transport = new InMemorySyncTransport();
      const { store, storage } = launch(transport);
      const bad: PracticeEvent = {
        type: "attempt_recorded",
        sessionId: asSessionId("s1"),
        attempt: {
          drillId: "d1",
          at: at(2),
          result: "hit",
          latencyMs: Number.NaN,
        },
      };

      expect(() => store.enqueue(bad)).toThrow(TypeError);
      expect(storage.pendingOutbox()).toEqual([]);
      expect(await store.drainOutbox()).toEqual([]);
      expect(transport.received()).toEqual([]);
      expect(storage.quarantinedOutbox()).toEqual([]);
    });

    it("enqueue refuses undefined", () => {
      const { store, storage } = launch();
      expect(() => store.enqueue(undefined as never)).toThrow();
      expect(storage.pendingOutbox()).toEqual([]);
    });

    it("freezes the outbound batch so a transport cannot clear drained events", async () => {
      let sawFrozenBatch = false;
      const { store } = launch({
        async push(batch) {
          expect(() => {
            (batch as { length: number }).length = 0;
          }).toThrow(/read only|Cannot assign/i);
          sawFrozenBatch = true;
        },
      });
      store.enqueue(sessionStarted);
      store.enqueue(attemptRecorded);

      const drained = await store.drainOutbox();
      expect(sawFrozenBatch).toBe(true);
      expect(drained).toEqual([sessionStarted, attemptRecorded]);
    });

    it("drain returns clones so mutating the result does not mutate the receiver", async () => {
      const transport = new InMemorySyncTransport();
      const { store } = launch(transport);
      store.enqueue(attemptRecorded);

      const drained = await store.drainOutbox();
      if (drained[0]?.type === "attempt_recorded") {
        drained[0].attempt.result = "miss";
      }

      expect(transport.received()).toEqual([attemptRecorded]);
    });
  },
);

describe("strict boundary guards", () => {
  it.each(["banana 7", "1", "garbage 2020", "2020", "not a date"])(
    "rejects loose timestamp %j",
    (value) => {
      expect(isISODateTime(value)).toBe(false);
    },
  );

  it("accepts toISOString timestamps", () => {
    expect(isISODateTime("2026-12-04T12:00:00.000Z")).toBe(true);
  });

  it.each(["2026-12-04", "2026-02-28"])("accepts calendar date %j", (value) => {
    expect(isCalendarDate(value)).toBe(true);
  });

  it.each(["banana", "2026-13-01", "2026-02-30", "1"])(
    "rejects calendar date %j",
    (value) => {
      expect(isCalendarDate(value)).toBe(false);
    },
  );

  it("rejects motivation with goalMinutes 0 and out-of-range songCompletion", () => {
    expect(
      matchesCacheSchema("motivation", {
        ...goodMotivation,
        daily: { ...goodMotivation.daily, goalMinutes: 0 },
      }),
    ).toBe(false);
    expect(
      matchesCacheSchema("motivation", {
        ...goodMotivation,
        streak: { ...goodMotivation.streak, current: -1 },
      }),
    ).toBe(false);
    expect(
      matchesCacheSchema("motivation", {
        ...goodMotivation,
        songCompletion: { track: 1.5 },
      }),
    ).toBe(false);
    expect(matchesCacheSchema("motivation", goodMotivation)).toBe(true);
  });

  it("rejects session_started with a loose at timestamp via cache/outbox shape", async () => {
    const fixture = STORAGE_KINDS[0]!.create();
    try {
      const transport = new InMemorySyncTransport();
      const storage = fixture.reopen();
      const store = new StorageSyncStore({ storage, transport });
      storage.appendOutbox(
        JSON.stringify({
          type: "session_started",
          sessionId: "s1",
          at: "banana 7",
        }),
      );
      expect(await store.drainOutbox()).toEqual([]);
      expect(storage.quarantinedOutbox()).toHaveLength(1);
      expect(transport.received()).toEqual([]);
    } finally {
      fixture.cleanup();
    }
  });

  it("rejects empty sessionId and negative latencyMs at enqueue", () => {
    const fixture = STORAGE_KINDS[0]!.create();
    try {
      const store = new StorageSyncStore({
        storage: fixture.reopen(),
        transport: new InMemorySyncTransport(),
      });
      expect(() =>
        store.enqueue({
          type: "session_started",
          sessionId: "" as never,
          at: at(1),
        }),
      ).toThrow(TypeError);
      expect(() =>
        store.enqueue({
          type: "attempt_recorded",
          sessionId: asSessionId("s1"),
          attempt: {
            drillId: "d1",
            at: at(2),
            result: "hit",
            latencyMs: -100,
          },
        }),
      ).toThrow(TypeError);
    } finally {
      fixture.cleanup();
    }
  });
});

describe("multi-instance drain lock", () => {
  it("does not double-push when two stores share one storage", async () => {
    const storage = new (
      await import("./in-memory-sync-storage")
    ).InMemorySyncStorage();
    const pushes: number[] = [];
    const transport = {
      async push(batch: readonly { eventId: string }[]) {
        pushes.push(batch.length);
        await new Promise((r) => setTimeout(r, 20));
      },
    };
    const a = new StorageSyncStore({ storage, transport });
    const b = new StorageSyncStore({ storage, transport });
    a.enqueue(sessionStarted);
    a.enqueue(attemptRecorded);

    const [ra, rb] = await Promise.all([a.drainOutbox(), b.drainOutbox()]);
    const returned = [...ra, ...rb];
    expect(pushes).toEqual([2]);
    expect(returned).toHaveLength(2);
    expect(storage.pendingOutbox()).toEqual([]);
  });
});
