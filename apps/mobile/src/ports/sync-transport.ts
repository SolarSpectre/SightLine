import type { PracticeEvent } from "../domain";

export type OutboxEntry = {
  /** Idempotency key. An event keeps the same id on every delivery attempt. */
  readonly eventId: string;
  readonly event: PracticeEvent;
};

/**
 * Remote destination for outbox events.
 *
 * Delivery is at-least-once. After a crash or a failed push, the same entry
 * arrives again with the same `eventId`, so the receiver must ignore an
 * `eventId` that it already holds.
 */
export interface SyncTransport {
  /**
   * Entries arrive oldest first. Resolve when the receiver holds every entry.
   * Reject to keep the whole batch pending.
   */
  push(batch: readonly OutboxEntry[]): Promise<void>;
}
