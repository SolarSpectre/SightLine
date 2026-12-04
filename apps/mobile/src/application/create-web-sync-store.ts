import { StorageSyncStore } from "../adapters";
import { StubSyncTransport } from "../adapters/sync-store/stub-sync-transport";
import { WebLocalStorageSyncStorage } from "../adapters/sync-store/web-local-storage-sync-storage";
import type { SyncStore } from "../ports";

/** Browser SyncStore using localStorage (survives reload). */
export function createWebSyncStore(): SyncStore {
  return new StorageSyncStore({
    storage: new WebLocalStorageSyncStorage(),
    transport: new StubSyncTransport(),
  });
}
