import type { SyncStore } from "../ports";
import { createWebSyncStore } from "./create-web-sync-store";

/** Web SyncStore. Must never import expo-sqlite, which web export cannot bundle. */
export function openAppSyncStore(): SyncStore {
  return createWebSyncStore();
}
