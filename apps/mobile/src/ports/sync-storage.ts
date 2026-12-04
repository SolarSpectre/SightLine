export type OutboxRow = {
  /** Insertion order. A storage never reuses a seq, even after the row is gone. */
  readonly seq: number;
  /** Idempotency key. Assigned once when the row is appended. */
  readonly eventId: string;
  readonly payload: string;
};

export type QuarantinedOutboxRow = OutboxRow & { readonly reason: string };

/**
 * Durable text storage under a SyncStore.
 *
 * Every method is synchronous, so a SyncStore write returns only after the
 * data is stored. Cache values and outbox payloads are JSON text. The
 * SyncStore serializes on the way in and parses on the way out. A storage
 * returns text as written and never interprets it.
 */
export interface SyncStorage {
  /**
   * When set, every SyncStore whose storage shares this key serializes
   * `drainOutbox` together — even across distinct handle objects over one
   * localStorage key or SQLite file.
   */
  readonly sharedDrainKey?: string;

  readCache(key: string): string | null;
  writeCache(key: string, value: string): void;

  appendOutbox(payload: string): void;
  /** Pending rows, oldest first. */
  pendingOutbox(): OutboxRow[];
  /** Removes every pending row with `seq <= throughSeq`. */
  ackOutboxThrough(throughSeq: number): void;

  /**
   * Moves one pending row out of the queue and keeps it for inspection.
   * Does nothing when the row is not pending.
   */
  quarantineOutbox(seq: number, reason: string): void;
  quarantinedOutbox(): QuarantinedOutboxRow[];
}
