import type { SyncStore } from "../ports";
import {
  createAppServices,
  type AppServices,
  type CreateAppServicesOptions,
} from "./create-app-services";
import { createMemorySyncStore } from "./create-sync-store";

export type BootAppServicesOptions = Omit<CreateAppServicesOptions, "syncStore">;

/**
 * Open a device SyncStore and build DI. On SecurityError / QuotaExceeded /
 * corrupt blob / missing native module, fall back to in-memory so the shell
 * still mounts.
 */
export function bootAppServices(
  openSyncStore: () => SyncStore,
  options: BootAppServicesOptions = {},
): AppServices {
  try {
    const syncStore = openSyncStore();
    // Touch storage so access / corrupt failures surface before React mounts.
    void syncStore.cacheGet("learnerProfile");
    return createAppServices({ ...options, syncStore });
  } catch {
    return createAppServices({
      ...options,
      syncStore: createMemorySyncStore(),
    });
  }
}
