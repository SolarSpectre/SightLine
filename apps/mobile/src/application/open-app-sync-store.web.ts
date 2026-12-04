import type { SyncStore } from "../ports";
import { createWebSyncStore } from "./create-web-sync-store";

export function openAppSyncStore(): SyncStore {
  return createWebSyncStore();
}
