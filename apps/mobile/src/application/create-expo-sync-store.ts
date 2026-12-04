import { StorageSyncStore } from "../adapters";
import { openExpoSqliteSyncStorage } from "../adapters/sync-store/expo-sqlite-sync-storage";
import { StubSyncTransport } from "../adapters/sync-store/stub-sync-transport";
import type { SyncStore } from "../ports";

/** SyncStore backed by expo-sqlite. Import only from the app entry / DI root. */
export function createExpoSyncStore(
  databaseName = "sightline-sync.db",
): SyncStore {
  return new StorageSyncStore({
    storage: openExpoSqliteSyncStorage(databaseName),
    transport: new StubSyncTransport(),
  });
}
