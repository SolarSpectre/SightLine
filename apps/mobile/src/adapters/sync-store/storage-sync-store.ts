import type { PracticeEvent } from "../../domain";
import type {
  OutboxEntry,
  SyncStorage,
  SyncStore,
  SyncTransport,
} from "../../ports";
import { isPracticeEvent, matchesCacheSchema } from "./persisted-shapes";

export type CorruptReason = "invalid_json" | "invalid_shape";

export type CorruptRecord =
  | { kind: "cache"; key: string; reason: CorruptReason }
  | { kind: "outbox"; eventId: string; reason: CorruptReason };

export type StorageSyncStoreOptions = {
  storage: SyncStorage;
  transport: SyncTransport;
  /** Receives every stored record that the store had to reject. */
  onCorrupt?: (record: CorruptRecord) => void;
};

type ParsedJson = { ok: true; value: unknown } | { ok: false };

function parseJson(text: string): ParsedJson {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

/**
 * SyncStore over a SyncStorage and a SyncTransport.
 *
 * A stored cache value that fails to parse reads as a miss. A stored event
 * that fails to parse moves to quarantine, so it cannot block later events.
 */
export class StorageSyncStore implements SyncStore {
  private readonly storage: SyncStorage;
  private readonly transport: SyncTransport;
  private readonly onCorrupt: (record: CorruptRecord) => void;
  private lastDrain: Promise<unknown> = Promise.resolve();

  constructor(options: StorageSyncStoreOptions) {
    this.storage = options.storage;
    this.transport = options.transport;
    this.onCorrupt = options.onCorrupt ?? (() => undefined);
  }

  cacheGet<T>(key: string): T | null {
    const text = this.storage.readCache(key);
    if (text === null) {
      return null;
    }
    const parsed = parseJson(text);
    if (!parsed.ok) {
      this.onCorrupt({ kind: "cache", key, reason: "invalid_json" });
      return null;
    }
    if (parsed.value === null) {
      return null;
    }
    if (!matchesCacheSchema(key, parsed.value)) {
      this.onCorrupt({ kind: "cache", key, reason: "invalid_shape" });
      return null;
    }
    return parsed.value as T;
  }

  cacheSet<T>(key: string, value: T): void {
    const text = JSON.stringify(value);
    if (text === undefined) {
      throw new TypeError(`cacheSet("${key}") needs a JSON-serializable value`);
    }
    const roundTripped: unknown = JSON.parse(text);
    if (roundTripped !== null && !matchesCacheSchema(key, roundTripped)) {
      throw new TypeError(`cacheSet("${key}"): value failed shape check`);
    }
    this.storage.writeCache(key, text);
  }

  enqueue(event: PracticeEvent): void {
    this.storage.appendOutbox(JSON.stringify(event));
  }

  /**
   * Pushes every pending event to the transport, oldest first, then removes
   * the pushed events. Resolves with the events it removed. Rejects with the
   * transport's error, and then every event stays pending for the next call.
   *
   * Calls run one at a time, so no event is returned by two calls.
   */
  drainOutbox(): Promise<PracticeEvent[]> {
    const drain = this.lastDrain.then(() => this.drainPending());
    this.lastDrain = drain.catch(() => undefined);
    return drain;
  }

  private async drainPending(): Promise<PracticeEvent[]> {
    const rows = this.storage.pendingOutbox();
    const batch: OutboxEntry[] = [];

    for (const row of rows) {
      const parsed = parseJson(row.payload);
      if (parsed.ok && isPracticeEvent(parsed.value)) {
        batch.push({ eventId: row.eventId, event: parsed.value });
        continue;
      }
      const reason: CorruptReason = parsed.ok
        ? "invalid_shape"
        : "invalid_json";
      this.storage.quarantineOutbox(row.seq, reason);
      this.onCorrupt({ kind: "outbox", eventId: row.eventId, reason });
    }

    const last = rows.at(-1);
    if (last === undefined || batch.length === 0) {
      return [];
    }

    await this.transport.push(batch);
    this.storage.ackOutboxThrough(last.seq);
    return batch.map((entry) => entry.event);
  }
}
