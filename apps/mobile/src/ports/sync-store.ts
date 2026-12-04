import type { PracticeEvent } from "../domain";

/** Durable cache + outbox (SQLite adapter later). */
export interface SyncStore {
  cacheGet<T>(key: string): T | null;
  cacheSet<T>(key: string, value: T): void;
  enqueue(event: PracticeEvent): void;
  drainOutbox(): Promise<PracticeEvent[]>;
}
