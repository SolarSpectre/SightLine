import type { SyncStore } from "../ports";
import { createExpoSyncStore } from "./create-expo-sync-store";

export function openAppSyncStore(): SyncStore {
  return createExpoSyncStore();
}
