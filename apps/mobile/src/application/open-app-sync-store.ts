import type { SyncStore } from "../ports";
import { createExpoSyncStore } from "./create-expo-sync-store";

/** Native SyncStore. Metro picks `open-app-sync-store.web.ts` on web. */
export function openAppSyncStore(): SyncStore {
  return createExpoSyncStore();
}
