import type { PracticeEvent } from "../../domain";
import type { OutboxEntry, SyncTransport } from "../../ports";

/** SyncTransport that accepts every push and dedupes by eventId in memory. */
export class InMemorySyncTransport implements SyncTransport {
  private readonly eventsById = new Map<string, PracticeEvent>();

  async push(batch: readonly OutboxEntry[]): Promise<void> {
    for (const { eventId, event } of batch) {
      if (!this.eventsById.has(eventId)) {
        this.eventsById.set(eventId, event);
      }
    }
  }

  /** Events accepted so far, in first-arrival order. */
  received(): PracticeEvent[] {
    return [...this.eventsById.values()];
  }
}
