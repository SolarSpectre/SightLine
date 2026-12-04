import { clonePracticeEvent, type PracticeEvent } from "../../domain";
import type {
  OutboxEntry,
  SyncStorage,
  SyncStore,
  SyncTransport,
} from "../../ports";
import {
  isKnownCacheKey,
  isPracticeEvent,
  matchesCacheSchema,
} from "./persisted-shapes";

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
/** Serializes drain across store instances that share one SyncStorage object. */
const drainTailByStorage = new WeakMap<object, Promise<unknown>>();
/** Serializes drain across distinct handles that share one durable backing store. */
const drainTailBySharedKey = new Map<string, Promise<unknown>>();

function readDrainTail(storage: SyncStorage): Promise<unknown> {
  const key = storage.sharedDrainKey;
  if (key !== undefined) {
    return drainTailBySharedKey.get(key) ?? Promise.resolve();
  }
  return drainTailByStorage.get(storage) ?? Promise.resolve();
}

function writeDrainTail(storage: SyncStorage, tail: Promise<unknown>): void {
  const key = storage.sharedDrainKey;
  if (key !== undefined) {
    drainTailBySharedKey.set(key, tail);
    return;
  }
  drainTailByStorage.set(storage, tail);
}

export class StorageSyncStore implements SyncStore {
  private readonly storage: SyncStorage;
  private readonly transport: SyncTransport;
  private readonly onCorrupt: (record: CorruptRecord) => void;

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
    let text: string | undefined;
    try {
      text = JSON.stringify(value);
    } catch {
      throw new TypeError(`cacheSet("${key}") needs a JSON-serializable value`);
    }
    if (text === undefined) {
      throw new TypeError(`cacheSet("${key}") needs a JSON-serializable value`);
    }
    // JSON.stringify turns NaN / Infinity / invalid Date / toJSON→null into null.
    if (text === "null" && value !== null) {
      throw new TypeError(
        `cacheSet("${key}"): value is not JSON-serializable without loss`,
      );
    }
    const roundTripped: unknown = JSON.parse(text);
    if (roundTripped === null) {
      if (isKnownCacheKey(key)) {
        throw new TypeError(`cacheSet("${key}"): value failed shape check`);
      }
      this.storage.writeCache(key, text);
      return;
    }
    if (!matchesCacheSchema(key, roundTripped)) {
      throw new TypeError(`cacheSet("${key}"): value failed shape check`);
    }
    this.storage.writeCache(key, text);
  }

  enqueue(event: PracticeEvent): void {
    let text: string | undefined;
    try {
      text = JSON.stringify(event);
    } catch {
      throw new TypeError("enqueue: event is not JSON-serializable");
    }
    if (text === undefined) {
      throw new TypeError("enqueue: event is not JSON-serializable");
    }
    const roundTripped: unknown = JSON.parse(text);
    if (!isPracticeEvent(roundTripped)) {
      throw new TypeError("enqueue: event failed PracticeEvent shape check");
    }
    this.storage.appendOutbox(text);
  }

  /**
   * Pushes every pending event to the transport, oldest first, then removes
   * the pushed events. Resolves with the events it removed. Rejects with the
   * transport's error, and then every event stays pending for the next call.
   *
   * Calls run one at a time per SyncStorage, including across store instances
   * that share the same storage.
   */
  drainOutbox(): Promise<PracticeEvent[]> {
    const previous = readDrainTail(this.storage);
    const drain = previous.catch(() => undefined).then(() => this.drainPending());
    writeDrainTail(this.storage, drain.catch(() => undefined));
    return drain;
  }

  private async drainPending(): Promise<PracticeEvent[]> {
    const rows = this.storage.pendingOutbox();
    const batch: OutboxEntry[] = [];

    for (const row of rows) {
      if (
        row == null ||
        typeof row !== "object" ||
        typeof row.seq !== "number" ||
        typeof row.eventId !== "string" ||
        typeof row.payload !== "string"
      ) {
        this.onCorrupt({
          kind: "outbox",
          eventId: "invalid-row",
          reason: "invalid_shape",
        });
        continue;
      }
      const parsed = parseJson(row.payload);
      if (parsed.ok && isPracticeEvent(parsed.value)) {
        batch.push({
          eventId: row.eventId,
          event: clonePracticeEvent(parsed.value),
        });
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

    const outbound = Object.freeze(
      batch.map((entry) =>
        Object.freeze({
          eventId: entry.eventId,
          event: entry.event,
        }),
      ),
    );
    await this.transport.push(outbound);
    this.storage.ackOutboxThrough(last.seq);
    return outbound.map((entry) => clonePracticeEvent(entry.event));
  }
}
