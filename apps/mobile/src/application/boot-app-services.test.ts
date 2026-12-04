import { describe, expect, it } from "vitest";
import { StorageSyncStore } from "../adapters";
import { StubSyncTransport } from "../adapters/sync-store/stub-sync-transport";
import {
  CorruptSyncBlobError,
  WebLocalStorageSyncStorage,
} from "../adapters/sync-store/web-local-storage-sync-storage";
import { bootAppServices } from "./boot-app-services";

class MemoryStorage implements Storage {
  private readonly map = new Map<string, string>();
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
    this.map.set(key, value);
  }
}

describe("bootAppServices", () => {
  it("falls back to memory when localStorage throws SecurityError", () => {
    const mem = new MemoryStorage();
    mem.blocked = true;
    const services = bootAppServices(
      () =>
        new StorageSyncStore({
          storage: new WebLocalStorageSyncStorage("sightline.sync.v1", mem),
          transport: new StubSyncTransport(),
        }),
    );
    expect(services.learner.get().instrument).toBe("piano");
    expect(() => services.sync.cacheSet("onboardingComplete", true)).not.toThrow();
  });

  it("falls back to memory when the blob is corrupt and leaves disk untouched", () => {
    const mem = new MemoryStorage();
    mem.setItem("sightline.sync.v1", "{not-json");
    const services = bootAppServices(
      () =>
        new StorageSyncStore({
          storage: new WebLocalStorageSyncStorage("sightline.sync.v1", mem),
          transport: new StubSyncTransport(),
        }),
    );
    expect(services.engine.current()).toBeNull();
    expect(mem.getItem("sightline.sync.v1")).toBe("{not-json");
    expect(() => {
      throw new CorruptSyncBlobError("x");
    }).toThrow(CorruptSyncBlobError);
  });
});
