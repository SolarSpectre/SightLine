import type { OutboxRow, QuarantinedOutboxRow, SyncStorage } from "../../ports";

/** SyncStorage backed by process memory. */
export class InMemorySyncStorage implements SyncStorage {
  private readonly cache = new Map<string, string>();
  private pending: OutboxRow[] = [];
  private readonly quarantined: QuarantinedOutboxRow[] = [];
  private lastSeq = 0;

  readCache(key: string): string | null {
    return this.cache.get(key) ?? null;
  }

  writeCache(key: string, value: string): void {
    this.cache.set(key, value);
  }

  appendOutbox(payload: string): void {
    this.lastSeq += 1;
    this.pending.push({
      seq: this.lastSeq,
      eventId: `mem-${this.lastSeq}`,
      payload,
    });
  }

  pendingOutbox(): OutboxRow[] {
    return [...this.pending];
  }

  ackOutboxThrough(throughSeq: number): void {
    this.pending = this.pending.filter((row) => row.seq > throughSeq);
  }

  quarantineOutbox(seq: number, reason: string): void {
    const row = this.pending.find((candidate) => candidate.seq === seq);
    if (row === undefined) {
      return;
    }
    this.pending = this.pending.filter((candidate) => candidate !== row);
    this.quarantined.push({ ...row, reason });
  }

  quarantinedOutbox(): QuarantinedOutboxRow[] {
    return [...this.quarantined];
  }
}
