import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  asISODateTime,
  asSessionId,
  type ISODateTime,
  type PracticeEvent,
} from "../../domain";
import type { OutboxEntry, SyncStorage, SyncTransport } from "../../ports";
import { InMemorySyncStorage } from "./in-memory-sync-storage";
import type { SqliteDatabase } from "./sqlite-migrations";
import { SqliteSyncStorage } from "./sqlite-sync-storage";

// node:sqlite ships with Node 22.5 and later. On an older Node the import
// fails, and the SQLite-backed tests skip themselves.
const nodeSqlite = await import("node:sqlite").catch(() => null);

export const sqliteAvailable = nodeSqlite !== null;

export type TestSqliteDatabase = SqliteDatabase & { close(): void };

/** A real SQLite database behind the interface that expo-sqlite satisfies. */
export function openSqliteFile(path: string): TestSqliteDatabase {
  if (nodeSqlite === null) {
    throw new Error("node:sqlite is not available on this Node version");
  }
  const db = new nodeSqlite.DatabaseSync(path);
  return {
    execSync: (source) => db.exec(source),
    runSync: (source, params) => db.prepare(source).run(...params),
    getAllSync: <Row>(source: string, params: (string | number | null)[]) =>
      db.prepare(source).all(...params) as Row[],
    withTransactionSync: (task) => {
      db.exec("BEGIN");
      try {
        task();
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    close: () => db.close(),
  };
}

/** One SQLite file in a temp directory, reopened on demand. */
export function createSqliteFile(): {
  open(): TestSqliteDatabase;
  cleanup(): void;
} {
  const directory = mkdtempSync(join(tmpdir(), "sightline-sync-"));
  const path = join(directory, "sync.db");
  let current: TestSqliteDatabase | null = null;
  return {
    open() {
      current?.close();
      current = openSqliteFile(path);
      return current;
    },
    cleanup() {
      current?.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

export type StorageFixture = {
  /** Opens the storage again over the data written so far, as a restart does. */
  reopen(): SyncStorage;
  cleanup(): void;
};

export type StorageKind = {
  name: string;
  available: boolean;
  create(): StorageFixture;
};

export const STORAGE_KINDS: StorageKind[] = [
  {
    name: "in-memory",
    available: true,
    create() {
      const storage = new InMemorySyncStorage();
      return { reopen: () => storage, cleanup: () => undefined };
    },
  },
  {
    name: "SQLite",
    available: sqliteAvailable,
    create() {
      const file = createSqliteFile();
      const drainKey = `sqlite:test:${Math.random().toString(36).slice(2)}`;
      return {
        reopen: () => new SqliteSyncStorage(file.open(), undefined, drainKey),
        cleanup: file.cleanup,
      };
    },
  },
];

export function at(second: number): ISODateTime {
  const padded = String(second).padStart(2, "0");
  return asISODateTime(`2026-12-04T12:00:${padded}.000Z`);
}

const SESSION_ID = asSessionId("session-1");

type EventOf<Type extends PracticeEvent["type"]> = Extract<
  PracticeEvent,
  { type: Type }
>;

export const sessionStarted: EventOf<"session_started"> = {
  type: "session_started",
  sessionId: SESSION_ID,
  at: at(0),
  songTargetId: "track-9",
};

export const attemptRecorded: EventOf<"attempt_recorded"> = {
  type: "attempt_recorded",
  sessionId: SESSION_ID,
  attempt: {
    drillId: "drill-1",
    at: at(5),
    result: "partial",
    latencyMs: 840,
    raw: {
      kind: "midi",
      notes: [
        { pitchMidi: 60, atMs: 0 },
        { pitchMidi: 64, atMs: 410 },
      ],
    },
  },
};

export const sessionCompleted: EventOf<"session_completed"> = {
  type: "session_completed",
  sessionId: SESSION_ID,
  at: at(30),
  minutes: 12,
};

export const songProgressed: EventOf<"song_progressed"> = {
  type: "song_progressed",
  songTargetId: "track-9",
  delta: 0.25,
  at: at(31),
};

/** One event of each PracticeEvent type, in the order a session emits them. */
export const SESSION_EVENTS: readonly PracticeEvent[] = [
  sessionStarted,
  attemptRecorded,
  sessionCompleted,
  songProgressed,
];

/** A transport that accepts every push and records each batch it was given. */
export function recordingTransport(): {
  transport: SyncTransport;
  pushes: OutboxEntry[][];
} {
  const pushes: OutboxEntry[][] = [];
  return {
    pushes,
    transport: {
      async push(batch) {
        pushes.push([...batch]);
      },
    },
  };
}
