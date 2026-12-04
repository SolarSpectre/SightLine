import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  asSkillId,
  asUserId,
  type LearnerSnapshot,
  type MotivationState,
  type SongTarget,
} from "../../domain";
import type { SyncTransport } from "../../ports";
import { loadContentPackV1 } from "../load-content-pack";
import { InMemorySyncTransport } from "./in-memory-sync-transport";
import { StorageSyncStore, type CorruptRecord } from "./storage-sync-store";
import {
  SESSION_EVENTS,
  STORAGE_KINDS,
  at,
  attemptRecorded,
  recordingTransport,
  sessionCompleted,
  sessionStarted,
  songProgressed,
  type StorageFixture,
} from "./test-support";

const learnerProfile: LearnerSnapshot = {
  userId: asUserId("local-user"),
  instrument: "voice",
  dailyGoalMinutes: 15,
  estimates: [
    {
      skillId: asSkillId("sight.pitch.treble.steps"),
      elo: 1042.5,
      samples: 7,
      updatedAt: at(1),
    },
  ],
};

const motivation: MotivationState = {
  daily: {
    date: "2026-12-04",
    goalMinutes: 15,
    completedMinutes: 12,
    met: false,
  },
  streak: { current: 3, best: 5, lastMetDate: "2026-12-03" },
  songCompletion: { "track-9": 0.25 },
};

const songTarget: SongTarget = {
  spotifyTrackId: "track-9",
  title: 'Clair de Lune "live" 🌙',
  artists: ["Claude Debussy"],
  durationMs: 303_000,
  source: "liked",
  practiceStatus: "active",
  completionRatio: 0.25,
};

for (const kind of STORAGE_KINDS) {
  describe.skipIf(!kind.available)(
    `StorageSyncStore over ${kind.name} storage`,
    () => {
      let fixture: StorageFixture;

      beforeEach(() => {
        fixture = kind.create();
      });

      afterEach(() => {
        fixture.cleanup();
      });

      /** Builds a store over the data written so far, as an app launch does. */
      function launch(transport: SyncTransport = new InMemorySyncTransport()) {
        const corrupt: CorruptRecord[] = [];
        const storage = fixture.reopen();
        const store = new StorageSyncStore({
          storage,
          transport,
          onCorrupt: (record) => corrupt.push(record),
        });
        return { storage, store, corrupt };
      }

      describe("cache", () => {
        it("misses a key that was never written", () => {
          expect(launch().store.cacheGet("learnerProfile")).toBeNull();
        });

        it("returns every cached value after a restart", () => {
          const contentPack = loadContentPackV1();
          const before = launch().store;
          before.cacheSet("contentPack", contentPack);
          before.cacheSet("contentVersion", contentPack.contentVersion);
          before.cacheSet("learnerProfile", learnerProfile);
          before.cacheSet("motivation", motivation);
          before.cacheSet("songTargets", [songTarget]);

          const { store, corrupt } = launch();

          expect(store.cacheGet("contentPack")).toEqual(contentPack);
          expect(store.cacheGet("contentVersion")).toBe(
            contentPack.contentVersion,
          );
          expect(store.cacheGet("learnerProfile")).toEqual(learnerProfile);
          expect(store.cacheGet("motivation")).toEqual(motivation);
          expect(store.cacheGet("songTargets")).toEqual([songTarget]);
          expect(corrupt).toEqual([]);
        });

        it("keeps the latest value written to a key", () => {
          const before = launch().store;
          before.cacheSet("motivation", motivation);
          const later: MotivationState = {
            ...motivation,
            daily: { ...motivation.daily, completedMinutes: 15, met: true },
          };
          before.cacheSet("motivation", later);

          expect(launch().store.cacheGet("motivation")).toEqual(later);
        });

        it("hands out a separate copy on every read", () => {
          const { store } = launch();
          const written = structuredClone(learnerProfile);
          store.cacheSet("learnerProfile", written);
          written.estimates.length = 0;

          const firstRead = store.cacheGet<LearnerSnapshot>("learnerProfile");
          firstRead?.estimates.pop();

          expect(store.cacheGet("learnerProfile")).toEqual(learnerProfile);
        });

        it("refuses a value that JSON cannot represent and keeps the old one", () => {
          const { store } = launch();
          store.cacheSet("contentVersion", "v1");

          expect(() => store.cacheSet("contentVersion", undefined)).toThrow(
            TypeError,
          );
          expect(store.cacheGet("contentVersion")).toBe("v1");
        });

        it("refuses a known-key value that fails its shape check", () => {
          const { store } = launch();
          store.cacheSet("learnerProfile", learnerProfile);

          expect(() => store.cacheSet("learnerProfile", {})).toThrow(TypeError);
          expect(store.cacheGet("learnerProfile")).toEqual(learnerProfile);
        });

        it("round-trips strings that SQLite text cannot hold raw", () => {
          const awkward = 'nul \u0000, lone surrogate \ud83c, quote "';
          launch().store.cacheSet("note", awkward);

          expect(launch().store.cacheGet("note")).toBe(awkward);
        });

        it("stores a key that has no declared shape as is", () => {
          launch().store.cacheSet("songs", { anything: [1, "two", null] });

          const { store, corrupt } = launch();
          expect(store.cacheGet("songs")).toEqual({
            anything: [1, "two", null],
          });
          expect(corrupt).toEqual([]);
        });
      });

      describe("outbox order", () => {
        it("delivers pending events oldest first", async () => {
          const receiver = new InMemorySyncTransport();
          const { store } = launch(receiver);
          SESSION_EVENTS.forEach((event) => store.enqueue(event));

          expect(await store.drainOutbox()).toEqual(SESSION_EVENTS);
          expect(receiver.received()).toEqual(SESSION_EVENTS);
        });

        it("keeps pending events and their order across a restart", async () => {
          const before = launch().store;
          SESSION_EVENTS.forEach((event) => before.enqueue(event));

          const receiver = new InMemorySyncTransport();
          const drained = await launch(receiver).store.drainOutbox();

          expect(drained).toEqual(SESSION_EVENTS);
          expect(receiver.received()).toEqual(SESSION_EVENTS);
        });

        it("leaves an event enqueued during a push for the next drain", async () => {
          const pushes: unknown[][] = [];
          let finishPush = () => {};
          const slow: SyncTransport = {
            push(batch) {
              pushes.push(batch.map((entry) => entry.event));
              return new Promise((resolve) => {
                finishPush = resolve;
              });
            },
          };
          const { store } = launch(slow);
          store.enqueue(sessionStarted);
          store.enqueue(attemptRecorded);

          const firstDrain = store.drainOutbox();
          await vi.waitFor(() => expect(pushes).toHaveLength(1));
          store.enqueue(sessionCompleted);
          finishPush();

          expect(await firstDrain).toEqual([sessionStarted, attemptRecorded]);

          const secondDrain = store.drainOutbox();
          await vi.waitFor(() => expect(pushes).toHaveLength(2));
          finishPush();

          expect(await secondDrain).toEqual([sessionCompleted]);
          expect(pushes).toEqual([
            [sessionStarted, attemptRecorded],
            [sessionCompleted],
          ]);
        });

        it("resolves with nothing and skips the transport when the outbox is empty", async () => {
          const { transport, pushes } = recordingTransport();

          expect(await launch(transport).store.drainOutbox()).toEqual([]);
          expect(pushes).toEqual([]);
        });
      });

      describe("outbox idempotency", () => {
        it("delivers each event once however often the outbox is drained", async () => {
          const { transport, pushes } = recordingTransport();
          const { store } = launch(transport);
          SESSION_EVENTS.forEach((event) => store.enqueue(event));

          await store.drainOutbox();

          expect(await store.drainOutbox()).toEqual([]);
          expect(await launch(transport).store.drainOutbox()).toEqual([]);
          expect(pushes).toHaveLength(1);
        });

        it("never returns one event from two overlapping drains", async () => {
          const { transport, pushes } = recordingTransport();
          const { store } = launch(transport);
          SESSION_EVENTS.forEach((event) => store.enqueue(event));

          const [first, second] = await Promise.all([
            store.drainOutbox(),
            store.drainOutbox(),
          ]);

          expect(first).toEqual(SESSION_EVENTS);
          expect(second).toEqual([]);
          expect(pushes).toHaveLength(1);
        });

        it("keeps every event pending, in order, when a push fails", async () => {
          const outage = new Error("offline");
          const { transport: receiver, pushes } = recordingTransport();
          let online = false;
          const flaky: SyncTransport = {
            async push(batch) {
              await receiver.push(batch);
              if (!online) {
                throw outage;
              }
            },
          };
          const { store } = launch(flaky);
          SESSION_EVENTS.forEach((event) => store.enqueue(event));

          await expect(store.drainOutbox()).rejects.toBe(outage);
          online = true;

          expect(await store.drainOutbox()).toEqual(SESSION_EVENTS);
          expect(pushes[1]).toEqual(pushes[0]);
        });

        it("re-sends the same event ids after a crash between push and removal", async () => {
          const receiver = new InMemorySyncTransport();
          const sentIds: string[][] = [];
          const { storage, store: beforeCrash } = launch({
            async push(batch) {
              sentIds.push(batch.map((entry) => entry.eventId));
              await receiver.push(batch);
            },
          });
          const realAck = storage.ackOutboxThrough.bind(storage);
          storage.ackOutboxThrough = () => {
            throw new Error("simulated crash after push");
          };
          SESSION_EVENTS.forEach((event) => beforeCrash.enqueue(event));
          await expect(beforeCrash.drainOutbox()).rejects.toThrow(
            /simulated crash/,
          );
          expect(receiver.received()).toEqual(SESSION_EVENTS);
          expect(storage.pendingOutbox().length).toBe(SESSION_EVENTS.length);
          storage.ackOutboxThrough = realAck;

          const afterCrash = launch({
            async push(batch) {
              sentIds.push(batch.map((entry) => entry.eventId));
              await receiver.push(batch);
            },
          }).store;
          const drained = await afterCrash.drainOutbox();

          expect(drained).toEqual(SESSION_EVENTS);
          expect(sentIds[1]).toEqual(sentIds[0]);
          expect(receiver.received()).toEqual(SESSION_EVENTS);
        });

        it("gives every enqueue its own event id, even for equal events", async () => {
          const { transport, pushes } = recordingTransport();
          const { store } = launch(transport);
          store.enqueue(songProgressed);
          store.enqueue(songProgressed);

          expect(await store.drainOutbox()).toEqual([
            songProgressed,
            songProgressed,
          ]);
          const ids = pushes.flat().map((entry) => entry.eventId);
          expect(new Set(ids).size).toBe(2);
        });

        it("never reuses an event id after the outbox empties or restarts", async () => {
          const { transport, pushes } = recordingTransport();
          const first = launch(transport).store;
          first.enqueue(sessionStarted);
          await first.drainOutbox();
          first.enqueue(attemptRecorded);
          await first.drainOutbox();

          const second = launch(transport).store;
          second.enqueue(sessionCompleted);
          await second.drainOutbox();

          const ids = pushes.flat().map((entry) => entry.eventId);
          expect(new Set(ids).size).toBe(3);
        });
      });

      describe("corrupt data", () => {
        it("reads a cache entry with broken JSON as a miss and lets it be rewritten", () => {
          const { storage, store, corrupt } = launch();
          store.cacheSet("contentVersion", "v1");
          storage.writeCache("motivation", '{"daily":{"date":"2026-12');

          expect(store.cacheGet("motivation")).toBeNull();
          expect(corrupt).toEqual([
            { kind: "cache", key: "motivation", reason: "invalid_json" },
          ]);
          expect(store.cacheGet("contentVersion")).toBe("v1");

          store.cacheSet("motivation", motivation);
          expect(launch().store.cacheGet("motivation")).toEqual(motivation);
        });

        it.each<[string, string, unknown]>([
          ["learnerProfile", "an empty object", {}],
          [
            "learnerProfile",
            "an unknown instrument",
            { ...learnerProfile, instrument: "kazoo" },
          ],
          [
            "learnerProfile",
            "a malformed estimate",
            { ...learnerProfile, estimates: [{ elo: "high" }] },
          ],
          [
            "learnerProfile",
            "a zero daily goal",
            { ...learnerProfile, dailyGoalMinutes: 0 },
          ],
          [
            "motivation",
            "minutes stored as text",
            {
              ...motivation,
              daily: { ...motivation.daily, completedMinutes: "12" },
            },
          ],
          ["motivation", "no streak", { ...motivation, streak: null }],
          ["songTargets", "a map, not a list", { "track-9": songTarget }],
          [
            "songTargets",
            "a status named after an Object.prototype member",
            [{ ...songTarget, practiceStatus: "constructor" }],
          ],
          ["contentVersion", "a number", 7],
          [
            "contentPack",
            "a pack that the content loader rejects",
            { contentVersion: "2", lessons: [], drills: [] },
          ],
        ])(
          "reads %s as a miss when another build stored %s",
          (key, _label, stored) => {
            const { storage, store, corrupt } = launch();
            storage.writeCache(key, JSON.stringify(stored));

            expect(store.cacheGet(key)).toBeNull();
            expect(corrupt).toEqual([
              { kind: "cache", key, reason: "invalid_shape" },
            ]);
          },
        );

        it("reads a cached null as a miss without calling it corrupt", () => {
          const { storage, store, corrupt } = launch();
          storage.writeCache("learnerProfile", "null");

          expect(store.cacheGet("learnerProfile")).toBeNull();
          expect(corrupt).toEqual([]);
        });

        it("refuses cacheSet(null) for a known key and keeps the prior value", () => {
          const { store } = launch();
          store.cacheSet("learnerProfile", learnerProfile);

          expect(() => store.cacheSet("learnerProfile", null)).toThrow(
            TypeError,
          );
          expect(store.cacheGet("learnerProfile")).toEqual(learnerProfile);
        });

        it("quarantines corrupt events and still delivers the valid ones in order", async () => {
          const brokenJson = '{"type":"session_started","sessionId":';
          const unknownType = JSON.stringify({ type: "constructor" });
          const badAttempt = JSON.stringify({
            ...attemptRecorded,
            attempt: { ...attemptRecorded.attempt, result: "nailed it" },
          });
          const nanMinutes = JSON.stringify({
            ...sessionCompleted,
            minutes: Number.NaN,
          });
          const receiver = new InMemorySyncTransport();
          const { storage, store, corrupt } = launch(receiver);
          store.enqueue(sessionStarted);
          storage.appendOutbox(brokenJson);
          store.enqueue(attemptRecorded);
          storage.appendOutbox(unknownType);
          storage.appendOutbox(badAttempt);
          store.enqueue(sessionCompleted);
          storage.appendOutbox(nanMinutes);

          const delivered = [sessionStarted, attemptRecorded, sessionCompleted];
          expect(await store.drainOutbox()).toEqual(delivered);
          expect(receiver.received()).toEqual(delivered);
          expect(corrupt.map((record) => record.reason)).toEqual([
            "invalid_json",
            "invalid_shape",
            "invalid_shape",
            "invalid_shape",
          ]);

          const afterRestart = launch(receiver);
          expect(await afterRestart.store.drainOutbox()).toEqual([]);
          expect(
            afterRestart.storage
              .quarantinedOutbox()
              .map(({ payload, reason }) => ({ payload, reason })),
          ).toEqual([
            { payload: brokenJson, reason: "invalid_json" },
            { payload: unknownType, reason: "invalid_shape" },
            { payload: badAttempt, reason: "invalid_shape" },
            { payload: nanMinutes, reason: "invalid_shape" },
          ]);
        });

        it("drains an outbox that holds only corrupt events without a push", async () => {
          const { transport, pushes } = recordingTransport();
          const { storage, store } = launch(transport);
          storage.appendOutbox("not json");

          expect(await store.drainOutbox()).toEqual([]);
          expect(pushes).toEqual([]);
          expect(storage.pendingOutbox()).toEqual([]);

          store.enqueue(songProgressed);
          expect(await store.drainOutbox()).toEqual([songProgressed]);
        });
      });
    },
  );
}
