import type { PracticeEvent } from "../../domain";
import type { OutboxEntry, SyncTransport } from "../../ports";

/**
 * Stub remote backend. Accepts every push and keeps one copy per eventId.
 * Device-local builds should not call drainOutbox until a real transport exists.
 */
export class StubSyncTransport implements SyncTransport {
  private readonly eventsById = new Map<string, PracticeEvent>();

  async push(batch: readonly OutboxEntry[]): Promise<void> {
    for (const { eventId, event } of batch) {
      if (!this.eventsById.has(eventId)) {
        this.eventsById.set(eventId, event);
      }
    }
  }

  received(): PracticeEvent[] {
    return [...this.eventsById.values()];
  }
}
