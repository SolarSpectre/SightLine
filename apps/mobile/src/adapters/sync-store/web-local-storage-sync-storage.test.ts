import { beforeEach, describe, expect, it } from "vitest";
import { StorageSyncStore } from "./storage-sync-store";
import { StubSyncTransport } from "./stub-sync-transport";
import { WebLocalStorageSyncStorage } from "./web-local-storage-sync-storage";
import { at, sessionStarted } from "./test-support";
import { asSessionId, asUserId, type LearnerSnapshot } from "../../domain";

class MemoryStorage implements Storage {
  private readonly map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    this.map.set(key, value);
  }
}

describe("WebLocalStorageSyncStorage", () => {
  let memory: MemoryStorage;

  beforeEach(() => {
    memory = new MemoryStorage();
  });

  it("survives a store reopen over the same localStorage", () => {
    const first = new StorageSyncStore({
      storage: new WebLocalStorageSyncStorage("t", memory),
      transport: new StubSyncTransport(),
    });
    const profile: LearnerSnapshot = {
      userId: asUserId("u1"),
      instrument: "piano",
      dailyGoalMinutes: 15,
      estimates: [],
    };
    first.cacheSet("learnerProfile", profile);
    first.enqueue({
      type: "session_started",
      sessionId: asSessionId("s1"),
      at: at(1),
    });

    const second = new StorageSyncStore({
      storage: new WebLocalStorageSyncStorage("t", memory),
      transport: new StubSyncTransport(),
    });
    expect(second.cacheGet("learnerProfile")).toEqual(profile);
    expect(second.cacheGet("learnerProfile")).not.toBeNull();
  });

  it("keeps pending outbox rows across reopen", async () => {
    const storage = new WebLocalStorageSyncStorage("outbox", memory);
    const transport = new StubSyncTransport();
    const first = new StorageSyncStore({ storage, transport });
    first.enqueue(sessionStarted);
    expect(storage.pendingOutbox()).toHaveLength(1);

    const second = new StorageSyncStore({
      storage: new WebLocalStorageSyncStorage("outbox", memory),
      transport,
    });
    expect(await second.drainOutbox()).toEqual([sessionStarted]);
    expect(transport.received()).toEqual([sessionStarted]);
  });
});
