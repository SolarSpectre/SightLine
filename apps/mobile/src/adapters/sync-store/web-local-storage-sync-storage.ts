import type { OutboxRow, QuarantinedOutboxRow, SyncStorage } from "../../ports";

export type WebSyncBlob = {
  cache: Record<string, string>;
  pending: OutboxRow[];
  quarantined: QuarantinedOutboxRow[];
  lastSeq: number;
};

/** Thrown when the localStorage blob is not recoverable JSON. */
export class CorruptSyncBlobError extends Error {
  override name = "CorruptSyncBlobError";
}

export type WebLocalStorageSyncStorageOptions = {
  storageKey?: string;
  store?: Storage;
  /** Fired when a stored row/blob field fails shape checks and is repaired. */
  onCorrupt?: (detail: { reason: string; seq?: number }) => void;
};

/**
 * SyncStorage for Expo web / browsers. Uses localStorage so reloads keep state
 * when expo-sqlite's native/WASM path is unavailable.
 *
 * Storage access errors (SecurityError / QuotaExceeded) propagate to the caller.
 * Unparseable blobs throw CorruptSyncBlobError and are left untouched on disk.
 */
export class WebLocalStorageSyncStorage implements SyncStorage {
  readonly sharedDrainKey: string;
  private readonly storageKey: string;
  private readonly store: Storage;
  private readonly onCorrupt: (detail: {
    reason: string;
    seq?: number;
  }) => void;

  constructor(
    storageKeyOrOptions: string | WebLocalStorageSyncStorageOptions = "sightline.sync.v1",
    storeArg?: Storage,
  ) {
    if (typeof storageKeyOrOptions === "string") {
      this.storageKey = storageKeyOrOptions;
      this.store = storeArg ?? globalThis.localStorage;
      this.onCorrupt = () => undefined;
    } else {
      this.storageKey = storageKeyOrOptions.storageKey ?? "sightline.sync.v1";
      this.store = storageKeyOrOptions.store ?? globalThis.localStorage;
      this.onCorrupt = storageKeyOrOptions.onCorrupt ?? (() => undefined);
    }
    this.sharedDrainKey = `localStorage:${this.storageKey}`;
  }

  readCache(key: string): string | null {
    const cache = this.read().cache;
    return Object.prototype.hasOwnProperty.call(cache, key)
      ? cache[key]!
      : null;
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
    // Do not swallow SecurityError — boot must fall back to memory.
    const raw = this.store.getItem(this.storageKey);
    if (!raw) {
      return cloneEmpty();
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new CorruptSyncBlobError(
        `sync blob at ${this.storageKey} is not valid JSON`,
      );
    }
    return normalizeBlob(parsed, this.onCorrupt);
  }

  private write(blob: WebSyncBlob): void {
    this.store.setItem(this.storageKey, JSON.stringify(blob));
  }
}

function cloneEmpty(): WebSyncBlob {
  return {
    cache: {},
    pending: [],
    quarantined: [],
    lastSeq: 0,
  };
}

function normalizeBlob(
  parsed: unknown,
  onCorrupt: (detail: { reason: string; seq?: number }) => void,
): WebSyncBlob {
  if (!isPlainObject(parsed)) {
    throw new CorruptSyncBlobError("sync blob root must be an object");
  }

  const cache: Record<string, string> = {};
  if (isPlainObject(parsed.cache)) {
    for (const [key, value] of Object.entries(parsed.cache)) {
      if (typeof value === "string") {
        cache[key] = value;
      }
    }
  } else if (parsed.cache !== undefined) {
    onCorrupt({ reason: "invalid_cache" });
  }

  const pending: OutboxRow[] = [];
  const quarantined: QuarantinedOutboxRow[] = [];

  if (Array.isArray(parsed.quarantined)) {
    for (const row of parsed.quarantined) {
      const normalized = normalizeOutboxRow(row);
      if (normalized) {
        quarantined.push({
          ...normalized,
          reason:
            isPlainObject(row) && typeof row.reason === "string"
              ? row.reason
              : "invalid_shape",
        });
      }
    }
  }

  if (Array.isArray(parsed.pending)) {
    for (const row of parsed.pending) {
      const normalized = normalizeOutboxRow(row);
      if (!normalized) {
        onCorrupt({ reason: "invalid_pending_row" });
        continue;
      }
      pending.push(normalized);
    }
  } else if (parsed.pending !== undefined) {
    onCorrupt({ reason: "invalid_pending" });
  }

  const lastSeq = coerceLastSeq(parsed.lastSeq, pending, quarantined, onCorrupt);

  return { cache, pending, quarantined, lastSeq };
}

function normalizeOutboxRow(row: unknown): OutboxRow | null {
  if (!isPlainObject(row)) {
    return null;
  }
  const seq = coerceSeq(row.seq);
  if (seq === null) {
    return null;
  }
  if (typeof row.eventId !== "string" || row.eventId.length === 0) {
    return null;
  }
  if (typeof row.payload !== "string") {
    return null;
  }
  return { seq, eventId: row.eventId, payload: row.payload };
}

function coerceSeq(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
    return Math.floor(raw);
  }
  if (typeof raw === "string" && /^\d+$/.test(raw)) {
    return Number(raw);
  }
  return null;
}

function coerceLastSeq(
  raw: unknown,
  pending: OutboxRow[],
  quarantined: QuarantinedOutboxRow[],
  onCorrupt: (detail: { reason: string }) => void,
): number {
  let fromField = 0;
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
    fromField = Math.floor(raw);
  } else if (typeof raw === "string" && /^\d+$/.test(raw)) {
    fromField = Number(raw);
    onCorrupt({ reason: "string_lastSeq" });
  } else if (raw !== undefined && raw !== null) {
    onCorrupt({ reason: "invalid_lastSeq" });
  }
  let maxRow = 0;
  for (const row of pending) {
    maxRow = Math.max(maxRow, row.seq);
  }
  for (const row of quarantined) {
    maxRow = Math.max(maxRow, row.seq);
  }
  return Math.max(fromField, maxRow);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function randomId(): string {
  return Math.random().toString(36).slice(2, 10);
}
