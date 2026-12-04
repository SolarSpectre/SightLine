import { StorageSyncStore } from "../adapters";
import { InMemorySyncStorage } from "../adapters/sync-store/in-memory-sync-storage";
import { StubSyncTransport } from "../adapters/sync-store/stub-sync-transport";
import type { SyncStore } from "../ports";

/** In-memory SyncStore for tests and fallback when expo-sqlite cannot open. */
export function createMemorySyncStore(): SyncStore {
  return new StorageSyncStore({
    storage: new InMemorySyncStorage(),
    transport: new StubSyncTransport(),
  });
}
