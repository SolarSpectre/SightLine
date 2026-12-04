import type { OutboxRow, QuarantinedOutboxRow, SyncStorage } from "../../ports";

type WebSyncBlob = {
  cache: Record<string, string>;
  pending: OutboxRow[];
  quarantined: QuarantinedOutboxRow[];
  lastSeq: number;
};

const EMPTY: WebSyncBlob = {
  cache: {},
  pending: [],
  quarantined: [],
  lastSeq: 0,
};

/**
 * SyncStorage for Expo web / browsers. Uses localStorage so reloads keep state
 * when expo-sqlite's native/WASM path is unavailable.
 */
export class WebLocalStorageSyncStorage implements SyncStorage {
  constructor(
    private readonly storageKey = "sightline.sync.v1",
    private readonly store: Storage = globalThis.localStorage,
  ) {}

  readCache(key: string): string | null {
    return this.read().cache[key] ?? null;
  }

  writeCache(key: string, value: string): void {
    const blob = this.read();
    blob.cache[key] = value;
    this.write(blob);
  }

  appendOutbox(payload: string): void {
    const blob = this.read();
    blob.lastSeq += 1;
    blob.pending.push({
      seq: blob.lastSeq,
      eventId: `web-${blob.lastSeq}-${randomId()}`,
      payload,
    });
    this.write(blob);
  }

  pendingOutbox(): OutboxRow[] {
    return this.read().pending.map((row) => ({ ...row }));
  }

  ackOutboxThrough(throughSeq: number): void {
    const blob = this.read();
    blob.pending = blob.pending.filter((row) => row.seq > throughSeq);
    this.write(blob);
  }

  quarantineOutbox(seq: number, reason: string): void {
    const blob = this.read();
    const row = blob.pending.find((candidate) => candidate.seq === seq);
    if (row === undefined) {
      return;
    }
    blob.pending = blob.pending.filter((candidate) => candidate !== row);
    blob.quarantined.push({ ...row, reason });
    this.write(blob);
  }

  quarantinedOutbox(): QuarantinedOutboxRow[] {
    return this.read().quarantined.map((row) => ({ ...row }));
  }

  private read(): WebSyncBlob {
    try {
      const raw = this.store.getItem(this.storageKey);
      if (!raw) {
        return { ...EMPTY, cache: {}, pending: [], quarantined: [] };
      }
      const parsed = JSON.parse(raw) as WebSyncBlob;
      return {
        cache: { ...parsed.cache },
        pending: [...(parsed.pending ?? [])],
        quarantined: [...(parsed.quarantined ?? [])],
        lastSeq: parsed.lastSeq ?? 0,
      };
    } catch {
      return { ...EMPTY, cache: {}, pending: [], quarantined: [] };
    }
  }

  private write(blob: WebSyncBlob): void {
    this.store.setItem(this.storageKey, JSON.stringify(blob));
  }
}

function randomId(): string {
  return Math.random().toString(36).slice(2, 10);
}
