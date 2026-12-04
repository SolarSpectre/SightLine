import type { SyncStore } from "../ports";
import { createAppServices, type AppServices } from "./create-app-services";
import { createMemorySyncStore } from "./create-sync-store";

/**
 * Open a device SyncStore and build DI. On SecurityError / QuotaExceeded /
 * corrupt blob / missing native module, fall back to in-memory so the shell
 * still mounts.
 */
export function bootAppServices(openSyncStore: () => SyncStore): AppServices {
  try {
    const syncStore = openSyncStore();
    // Touch storage so access / corrupt failures surface before React mounts.
    void syncStore.cacheGet("learnerProfile");
    return createAppServices({ syncStore });
  } catch {
    return createAppServices({ syncStore: createMemorySyncStore() });
  }
}
