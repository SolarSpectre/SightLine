import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  asSessionId,
  asSkillId,
  asUserId,
  type LearnerSnapshot,
  type MotivationState,
  type PracticeEvent,
} from "../../domain";
import {
  createAppServices,
  mergeLearnerSnapshots,
} from "../../application/create-app-services";
import { InMemorySyncStorage } from "./in-memory-sync-storage";
import { InMemorySyncTransport } from "./in-memory-sync-transport";
import { isPracticeEvent } from "./persisted-shapes";
import { SqliteSyncStorage } from "./sqlite-sync-storage";
import { StorageSyncStore } from "./storage-sync-store";
import { StubSyncTransport } from "./stub-sync-transport";
import {
  CorruptSyncBlobError,
  WebLocalStorageSyncStorage,
} from "./web-local-storage-sync-storage";
import {
  at,
  attemptRecorded,
  openSqliteFile,
  sessionStarted,
  sqliteAvailable,
} from "./test-support";

class MemoryStorage implements Storage {
  private readonly map = new Map<string, string>();
  quotaUnits = Number.POSITIVE_INFINITY;
  blocked = false;
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    if (this.blocked) {
      const err = new Error("Access is denied");
      err.name = "SecurityError";
      throw err;
    }
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    if (this.blocked) {
      const err = new Error("Access is denied");
      err.name = "SecurityError";
      throw err;
    }
    if (key.length + value.length > this.quotaUnits) {
      const err = new Error("QuotaExceededError");
      err.name = "QuotaExceededError";
      throw err;
    }
    this.map.set(key, value);
  }
}

describe("review-4 web localStorage boundary", () => {
  it("propagates SecurityError from getItem instead of wiping into empty", () => {
    const mem = new MemoryStorage();
    mem.setItem(
      "k",
      JSON.stringify({
        cache: {},
        pending: [],
        quarantined: [],
        lastSeq: 0,
      }),
    );
    mem.blocked = true;
    const storage = new WebLocalStorageSyncStorage("k", mem);
    expect(() => storage.readCache("learnerProfile")).toThrow(/Access is denied/);
  });

  it("propagates QuotaExceededError from setItem", () => {
    const mem = new MemoryStorage();
    mem.quotaUnits = 8;
    const storage = new WebLocalStorageSyncStorage("k", mem);
    expect(() => storage.writeCache("x", "this-is-too-long")).toThrow(
      /QuotaExceeded/,
    );
  });

  it("coerces string lastSeq so append does not concatenate", () => {
    const mem = new MemoryStorage();
    mem.setItem(
      "k",
      JSON.stringify({
        cache: {},
        pending: [],
        quarantined: [],
        lastSeq: "5",
      }),
    );
    const storage = new WebLocalStorageSyncStorage("k", mem);
    const store = new StorageSyncStore({
      storage,
      transport: new StubSyncTransport(),
    });
    store.enqueue(sessionStarted);
    const rows = storage.pendingOutbox();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.seq).toBe(6);
    expect(typeof rows[0]!.seq).toBe("number");
    expect(rows[0]!.eventId.startsWith("web-6-")).toBe(true);
  });

  it("drops pending:[null] so drainOutbox can finish", async () => {
    const mem = new MemoryStorage();
    mem.setItem(
      "k",
      JSON.stringify({
        cache: {},
        pending: [
          null,
          {
            seq: 2,
            eventId: "web-2-x",
            payload: JSON.stringify(sessionStarted),
          },
        ],
        quarantined: [],
        lastSeq: 2,
      }),
    );
    const storage = new WebLocalStorageSyncStorage("k", mem);
    const transport = new InMemorySyncTransport();
    const store = new StorageSyncStore({ storage, transport });
    expect(storage.pendingOutbox()).toHaveLength(1);
    await expect(store.drainOutbox()).resolves.toEqual([sessionStarted]);
    expect(storage.pendingOutbox()).toEqual([]);
    await expect(store.drainOutbox()).resolves.toEqual([]);
  });

  it("throws CorruptSyncBlobError on invalid JSON and leaves the blob intact", () => {
    const mem = new MemoryStorage();
    mem.setItem("k", "{not-json");
    const storage = new WebLocalStorageSyncStorage("k", mem);
    expect(() => storage.readCache("learnerProfile")).toThrow(
      CorruptSyncBlobError,
    );
    expect(mem.getItem("k")).toBe("{not-json");
  });

  it("ackOutboxThrough removes acknowledged rows (pins web ack mutant)", async () => {
    const mem = new MemoryStorage();
    const storage = new WebLocalStorageSyncStorage("k", mem);
    const store = new StorageSyncStore({
      storage,
      transport: new InMemorySyncTransport(),
    });
    store.enqueue(sessionStarted);
    store.enqueue(attemptRecorded);
    await store.drainOutbox();
    expect(storage.pendingOutbox()).toEqual([]);
  });

  it("quarantineOutbox keeps the row for inspection (pins quarantine mutant)", () => {
    const mem = new MemoryStorage();
    const storage = new WebLocalStorageSyncStorage("k", mem);
    const store = new StorageSyncStore({
      storage,
      transport: new StubSyncTransport(),
    });
    store.enqueue(sessionStarted);
    const seq = storage.pendingOutbox()[0]!.seq;
    storage.quarantineOutbox(seq, "invalid_shape");
    expect(storage.pendingOutbox()).toEqual([]);
    expect(storage.quarantinedOutbox()).toHaveLength(1);
    expect(storage.quarantinedOutbox()[0]!.reason).toBe("invalid_shape");
  });

  it("keeps lastSeq above existing pending max when field is missing", () => {
    const mem = new MemoryStorage();
    mem.setItem(
      "k",
      JSON.stringify({
        cache: {},
        pending: [
          {
            seq: 5,
            eventId: "web-5-old",
            payload: JSON.stringify(sessionStarted),
          },
        ],
        quarantined: [],
      }),
    );
    const storage = new WebLocalStorageSyncStorage("k", mem);
    const store = new StorageSyncStore({
      storage,
      transport: new StubSyncTransport(),
    });
    store.enqueue(attemptRecorded);
    expect(storage.pendingOutbox().map((row) => row.seq)).toEqual([5, 6]);
  });

  it("does not double-push when two web handles share one key", async () => {
    const mem = new MemoryStorage();
    const pushes: number[] = [];
    const transport = {
      async push(batch: readonly { eventId: string }[]) {
        pushes.push(batch.length);
        await new Promise((r) => setTimeout(r, 20));
      },
    };
    const a = new StorageSyncStore({
      storage: new WebLocalStorageSyncStorage("shared", mem),
      transport,
    });
    const b = new StorageSyncStore({
      storage: new WebLocalStorageSyncStorage("shared", mem),
      transport,
    });
    a.enqueue(sessionStarted);
    a.enqueue(attemptRecorded);
    const [ra, rb] = await Promise.all([a.drainOutbox(), b.drainOutbox()]);
    expect(pushes).toEqual([2]);
    expect([...ra, ...rb]).toHaveLength(2);
  });
});

describe.skipIf(!sqliteAvailable)("review-4 sqlite shared drain key", () => {
  it("does not double-push when two sqlite handles share one file", async () => {
    const directory = mkdtempSync(join(tmpdir(), "sightline-r4-"));
    const path = join(directory, "sync.db");
    const key = `sqlite:${path}`;
    try {
      const dbA = openSqliteFile(path);
      const dbB = openSqliteFile(path);
      const pushes: number[] = [];
      const transport = {
        async push(batch: readonly { eventId: string }[]) {
          pushes.push(batch.length);
          await new Promise((r) => setTimeout(r, 20));
        },
      };
      const storeA = new StorageSyncStore({
        storage: new SqliteSyncStorage(dbA, undefined, key),
        transport,
      });
      const storeB = new StorageSyncStore({
        storage: new SqliteSyncStorage(dbB, undefined, key),
        transport,
      });
      storeA.enqueue(sessionStarted);
      storeA.enqueue(attemptRecorded);
      const [ra, rb] = await Promise.all([
        storeA.drainOutbox(),
        storeB.drainOutbox(),
      ]);
      expect(pushes).toEqual([2]);
      expect([...ra, ...rb]).toHaveLength(2);
      dbA.close();
      dbB.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe("review-4 DI + engine residuals", () => {
  it("rejects empty songTargetId before the engine can wedge", async () => {
    const services = createAppServices({ today: "2026-04-04" });
    await expect(
      services.engine.startSession({
        instrument: "piano",
        mode: "sight_reading",
        songTargetId: "",
      }),
    ).rejects.toThrow(/songTargetId/);
    expect(services.engine.current()).toBeNull();
  });

  it("rolls back startSession when onEvent enqueue hits quota", async () => {
    const storage = new InMemorySyncStorage();
    let failWrites = false;
    const flaky = {
      readCache: (k: string) => storage.readCache(k),
      writeCache: (k: string, v: string) => {
        if (failWrites) throw new Error("QuotaExceededError");
        storage.writeCache(k, v);
      },
      appendOutbox: (p: string) => {
        if (failWrites) throw new Error("QuotaExceededError");
        storage.appendOutbox(p);
      },
      pendingOutbox: () => storage.pendingOutbox(),
      ackOutboxThrough: (s: number) => storage.ackOutboxThrough(s),
      quarantineOutbox: (s: number, r: string) =>
        storage.quarantineOutbox(s, r),
      quarantinedOutbox: () => storage.quarantinedOutbox(),
    };
    const services = createAppServices({
      syncStore: new StorageSyncStore({
        storage: flaky,
        transport: new StubSyncTransport(),
      }),
      today: "2026-04-04",
    });
    failWrites = true;
    await expect(
      services.engine.startSession({
        instrument: "piano",
        mode: "sight_reading",
        minutes: 3,
      }),
    ).rejects.toThrow(/QuotaExceeded/);
    expect(services.engine.current()).toBeNull();
    failWrites = false;
    await expect(
      services.engine.startSession({
        instrument: "piano",
        mode: "sight_reading",
        minutes: 3,
      }),
    ).resolves.toBeTruthy();
  });

  it("keeps motivation memory aligned with disk when endSession enqueue fails", async () => {
    const storage = new InMemorySyncStorage();
    let failOutbox = false;
    const flaky = {
      readCache: (k: string) => storage.readCache(k),
      writeCache: (k: string, v: string) => storage.writeCache(k, v),
      appendOutbox: (p: string) => {
        if (failOutbox) throw new Error("QuotaExceededError");
        storage.appendOutbox(p);
      },
      pendingOutbox: () => storage.pendingOutbox(),
      ackOutboxThrough: (s: number) => storage.ackOutboxThrough(s),
      quarantineOutbox: (s: number, r: string) =>
        storage.quarantineOutbox(s, r),
      quarantinedOutbox: () => storage.quarantinedOutbox(),
    };
    let now = Date.parse("2026-04-04T12:00:00.000Z");
    const services = createAppServices({
      syncStore: new StorageSyncStore({
        storage: flaky,
        transport: new StubSyncTransport(),
      }),
      today: "2026-04-04",
      now: () => new Date(now),
    });
    const session = await services.engine.startSession({
      instrument: "voice",
      mode: "sight_reading",
      minutes: 1,
    });
    now += 15 * 60_000;
    await services.engine.submitAttempt({
      drillId: session.planned[0]!.drillId,
      result: "hit",
      raw: { kind: "manual", choice: "hit" },
    });
    failOutbox = true;
    await expect(services.engine.endSession()).rejects.toThrow(/QuotaExceeded/);
    expect(services.engine.current()).toBeNull();
    expect(services.ledger.today().completedMinutes).toBe(0);
    expect(
      services.sync.cacheGet<MotivationState>("motivation")?.daily
        .completedMinutes,
    ).toBe(0);
    expect(
      storage
        .pendingOutbox()
        .some((row) => JSON.parse(row.payload).type === "session_completed"),
    ).toBe(false);
  });

  it("persists day-roll on boot so the next cold start sees today", () => {
    const storage = new InMemorySyncStorage();
    const transport = new StubSyncTransport();
    const seed = new StorageSyncStore({ storage, transport });
    seed.cacheSet<MotivationState>("motivation", {
      daily: {
        date: "2026-04-04",
        goalMinutes: 15,
        completedMinutes: 15,
        met: true,
      },
      streak: { current: 3, best: 3, lastMetDate: "2026-04-04" },
      songCompletion: {},
    });

    createAppServices({
      syncStore: new StorageSyncStore({ storage, transport }),
      today: "2026-04-07",
    });
    const persisted = new StorageSyncStore({
      storage,
      transport,
    }).cacheGet<MotivationState>("motivation");
    expect(persisted?.daily.date).toBe("2026-04-07");
    expect(persisted?.daily.completedMinutes).toBe(0);
    expect(persisted?.streak.current).toBe(0);
  });

  it("adds peer-tab motivation minutes instead of clobbering them", async () => {
    const storage = new InMemorySyncStorage();
    const transport = new StubSyncTransport();
    let nowA = Date.parse("2026-04-04T12:00:00.000Z");
    const tabA = createAppServices({
      syncStore: new StorageSyncStore({ storage, transport }),
      today: "2026-04-04",
      defaultDrillCount: 1,
      now: () => new Date(nowA),
    });
    const sessionA = await tabA.engine.startSession({
      instrument: "piano",
      mode: "sight_reading",
      minutes: 1,
    });
    nowA += 60_000;
    await tabA.engine.submitAttempt({
      drillId: sessionA.planned[0]!.drillId,
      result: "hit",
      raw: { kind: "manual", choice: "hit" },
    });
    await tabA.engine.endSession();
    const minutesA = tabA.ledger.today().completedMinutes;
    expect(minutesA).toBeGreaterThan(0);

    let nowB = Date.parse("2026-04-04T12:05:00.000Z");
    const tabB = createAppServices({
      syncStore: new StorageSyncStore({ storage, transport }),
      today: "2026-04-04",
      defaultDrillCount: 1,
      now: () => new Date(nowB),
    });
    expect(tabB.ledger.today().completedMinutes).toBe(minutesA);
    const sessionB = await tabB.engine.startSession({
      instrument: "voice",
      mode: "sight_reading",
      minutes: 1,
    });
    nowB += 60_000;
    await tabB.engine.submitAttempt({
      drillId: sessionB.planned[0]!.drillId,
      result: "hit",
      raw: { kind: "manual", choice: "hit" },
    });
    await tabB.engine.endSession();

    const persisted = tabB.sync.cacheGet<MotivationState>("motivation");
    expect(persisted?.daily.completedMinutes).toBeGreaterThan(minutesA);
    expect(persisted?.daily.completedMinutes).toBeCloseTo(minutesA * 2, 5);
  });

  it("corrupt web blob does not get wiped by boot persist when open falls back", () => {
    const mem = new MemoryStorage();
    mem.setItem("sightline.sync.v1", "{not-json");
    expect(() => {
      const storage = new WebLocalStorageSyncStorage("sightline.sync.v1", mem);
      createAppServices({
        syncStore: new StorageSyncStore({
          storage,
          transport: new StubSyncTransport(),
        }),
      });
    }).toThrow(CorruptSyncBlobError);
    expect(mem.getItem("sightline.sync.v1")).toBe("{not-json");
  });
});

describe("review-4 shape guards (mutant pins)", () => {
  it.each([
    [
      "empty drillId",
      {
        type: "attempt_recorded",
        sessionId: asSessionId("s1"),
        attempt: {
          drillId: "",
          at: at(1),
          result: "hit" as const,
        },
      },
    ],
    [
      "empty sessionId",
      {
        type: "session_started",
        sessionId: "" as never,
        at: at(1),
      },
    ],
    [
      "empty songTargetId on session_started",
      {
        type: "session_started",
        sessionId: asSessionId("s1"),
        at: at(1),
        songTargetId: "",
      },
    ],
    [
      "empty songTargetId on song_progressed",
      {
        type: "song_progressed",
        songTargetId: "",
        delta: 0.1,
        at: at(1),
      },
    ],
    [
      "empty skillId",
      null,
    ],
  ] as const)("isPracticeEvent / cacheSet refuse %s", (label, event) => {
    if (label === "empty skillId") {
      const bad: LearnerSnapshot = {
        userId: asUserId("u1"),
        instrument: "piano",
        dailyGoalMinutes: 15,
        estimates: [
          {
            skillId: asSkillId(""),
            elo: 1000,
            samples: 1,
            updatedAt: at(1),
          },
        ],
      };
      // asSkillId may still brand an empty string — shape check must refuse.
      const store = new StorageSyncStore({
        storage: new InMemorySyncStorage(),
        transport: new StubSyncTransport(),
      });
      expect(() => store.cacheSet("learnerProfile", bad)).toThrow(TypeError);
      return;
    }
    expect(isPracticeEvent(event)).toBe(false);
    const store = new StorageSyncStore({
      storage: new InMemorySyncStorage(),
      transport: new StubSyncTransport(),
    });
    expect(() => store.enqueue(event as PracticeEvent)).toThrow(TypeError);
  });

  it("cacheSet refuses empty SongTarget ids and titles", () => {
    const store = new StorageSyncStore({
      storage: new InMemorySyncStorage(),
      transport: new StubSyncTransport(),
    });
    expect(() =>
      store.cacheSet("songTargets", [
        {
          spotifyTrackId: "",
          title: "x",
          artists: ["a"],
          durationMs: 1,
          source: "liked",
          practiceStatus: "queued",
          completionRatio: 0,
        },
      ]),
    ).toThrow(TypeError);
    expect(() =>
      store.cacheSet("songTargets", [
        {
          spotifyTrackId: "t1",
          title: "",
          artists: ["a"],
          durationMs: 1,
          source: "liked",
          practiceStatus: "queued",
          completionRatio: 0,
        },
      ]),
    ).toThrow(TypeError);
    expect(() =>
      store.cacheSet("songTargets", [
        {
          spotifyTrackId: "t1",
          title: "x",
          artists: ["a"],
          durationMs: 1,
          source: "playlist",
          playlistId: "",
          practiceStatus: "queued",
          completionRatio: 0,
        },
      ]),
    ).toThrow(TypeError);
  });

  it("enqueue refuses non-positive sampleRateHz and negative midi atMs", () => {
    const store = new StorageSyncStore({
      storage: new InMemorySyncStorage(),
      transport: new StubSyncTransport(),
    });
    expect(() =>
      store.enqueue({
        type: "attempt_recorded",
        sessionId: asSessionId("s1"),
        attempt: {
          drillId: "d1",
          at: at(1),
          result: "hit",
          raw: { kind: "pitch", hz: [440], sampleRateHz: 0 },
        },
      }),
    ).toThrow(TypeError);
    expect(() =>
      store.enqueue({
        type: "attempt_recorded",
        sessionId: asSessionId("s1"),
        attempt: {
          drillId: "d1",
          at: at(1),
          result: "hit",
          raw: {
            kind: "midi",
            notes: [{ pitchMidi: 60, atMs: -1 }],
          },
        },
      }),
    ).toThrow(TypeError);
  });

  it("mergeLearnerSnapshots keeps the richer peer estimate", () => {
    const disk: LearnerSnapshot = {
      userId: asUserId("u1"),
      instrument: "piano",
      dailyGoalMinutes: 15,
      estimates: [
        {
          skillId: asSkillId("sight.pitch.treble.steps"),
          elo: 900,
          samples: 4,
          updatedAt: at(1),
        },
      ],
    };
    const local: LearnerSnapshot = {
      userId: asUserId("u1"),
      instrument: "voice",
      dailyGoalMinutes: 15,
      estimates: [
        {
          skillId: asSkillId("sight.pitch.treble.steps"),
          elo: 950,
          samples: 2,
          updatedAt: at(0),
        },
      ],
    };
    const merged = mergeLearnerSnapshots(disk, local);
    expect(merged.instrument).toBe("voice");
    expect(merged.estimates[0]?.samples).toBe(4);
  });
});
