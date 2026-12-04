import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MotivationState } from "../../domain";
import { InMemorySyncTransport } from "./in-memory-sync-transport";
import {
  MIGRATIONS,
  SHIPPED_V1_SQL,
  SchemaCorruptError,
  SchemaTooNewError,
  migrate,
  schemaVersion,
  type Migration,
  type SqliteDatabase,
} from "./sqlite-migrations";
import { SqliteSyncStorage } from "./sqlite-sync-storage";
import { StorageSyncStore } from "./storage-sync-store";
import {
  attemptRecorded,
  createSqliteFile,
  sessionStarted,
  songProgressed,
  sqliteAvailable,
} from "./test-support";

/** Independent pin of v1 DDL. Editing SHIPPED_V1_SQL alone fails this equality. */
const PINNED_V1_SQL = `
      CREATE TABLE cache (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL
      );
      CREATE TABLE outbox (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT NOT NULL UNIQUE DEFAULT (lower(hex(randomblob(16)))),
        payload TEXT NOT NULL
      );
      CREATE TABLE outbox_quarantine (
        seq INTEGER PRIMARY KEY NOT NULL,
        event_id TEXT NOT NULL,
        payload TEXT NOT NULL,
        reason TEXT NOT NULL
      );
    `;

const motivation: MotivationState = {
  daily: {
    date: "2026-12-04",
    goalMinutes: 15,
    completedMinutes: 12,
    met: false,
  },
  streak: { current: 3, best: 5, lastMetDate: "2026-12-03" },
  songCompletion: {},
};

const addWrittenAt: Migration = (db) =>
  db.execSync(
    "ALTER TABLE cache ADD COLUMN written_at TEXT NOT NULL DEFAULT 'before v2'",
  );

function tableExists(db: SqliteDatabase, name: string): boolean {
  const rows = db.getAllSync(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    [name],
  );
  return rows.length > 0;
}

describe.skipIf(!sqliteAvailable)("SQLite sync storage migrations", () => {
  let file: ReturnType<typeof createSqliteFile>;

  beforeEach(() => {
    file = createSqliteFile();
  });

  afterEach(() => {
    file.cleanup();
  });

  function storeOver(
    storage: SqliteSyncStorage,
    transport = new InMemorySyncTransport(),
  ) {
    return new StorageSyncStore({ storage, transport });
  }

  /** Writes state and two pending events with the schema this build ships. */
  function writeWithShippedSchema(): void {
    const store = storeOver(new SqliteSyncStorage(file.open()));
    store.cacheSet("motivation", motivation);
    store.enqueue(sessionStarted);
    store.enqueue(attemptRecorded);
  }

  it("pins the shipped v1 DDL so edits to SHIPPED_V1_SQL fail this suite", () => {
    expect(SHIPPED_V1_SQL).toBe(PINNED_V1_SQL);
    expect(PINNED_V1_SQL).toContain("UNIQUE DEFAULT (lower(hex(randomblob(16))))");
    expect(MIGRATIONS).toHaveLength(1);
  });

  it("rejects a negative user_version without mutating the database", () => {
    const db = file.open();
    db.execSync("PRAGMA user_version = -1");
    expect(() => migrate(db, MIGRATIONS)).toThrow(SchemaCorruptError);
    expect(schemaVersion(db)).toBe(-1);
    expect(tableExists(db, "cache")).toBe(false);
    expect(() => new SqliteSyncStorage(db)).toThrow(SchemaCorruptError);
    expect(tableExists(db, "cache")).toBe(false);
  });

  it("brings an empty database to the latest schema version", () => {
    const db = file.open();

    new SqliteSyncStorage(db);

    expect(schemaVersion(db)).toBe(MIGRATIONS.length);
  });

  it("keeps expo-sqlite out of the adapters barrel used by Node tests", () => {
    const barrel = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "..", "index.ts"),
      "utf8",
    );
    expect(barrel).not.toMatch(/expo-sqlite/);
    expect(barrel).not.toMatch(/openExpoSqliteSyncStorage/);
    expect(barrel).not.toMatch(/InMemorySyncStorage/);
    expect(barrel).not.toMatch(/InMemorySyncTransport/);
  });

  it("upgrades an older database and keeps its cache and pending events", async () => {
    writeWithShippedSchema();

    const db = file.open();
    const receiver = new InMemorySyncTransport();
    const store = storeOver(
      new SqliteSyncStorage(db, [...MIGRATIONS, addWrittenAt]),
      receiver,
    );

    expect(schemaVersion(db)).toBe(MIGRATIONS.length + 1);
    expect(db.getAllSync("SELECT key, written_at FROM cache", [])).toEqual([
      { key: "motivation", written_at: "before v2" },
    ]);
    expect(store.cacheGet("motivation")).toEqual(motivation);
    expect(await store.drainOutbox()).toEqual([
      sessionStarted,
      attemptRecorded,
    ]);
    expect(receiver.received()).toEqual([sessionStarted, attemptRecorded]);
  });

  it("runs pending migrations in order, each exactly once across restarts", () => {
    const ran: string[] = [];
    const migrations: Migration[] = [
      ...MIGRATIONS,
      () => ran.push("v2"),
      () => ran.push("v3"),
    ];
    new SqliteSyncStorage(file.open());

    new SqliteSyncStorage(file.open(), migrations);
    new SqliteSyncStorage(file.open(), migrations);
    new SqliteSyncStorage(file.open(), [...migrations, () => ran.push("v4")]);

    expect(ran).toEqual(["v2", "v3", "v4"]);
  });

  it("rolls a failed migration back and applies it on a later open", () => {
    writeWithShippedSchema();
    const failsHalfway: Migration = (db) => {
      db.execSync("CREATE TABLE half_done (id INTEGER PRIMARY KEY)");
      throw new Error("disk full");
    };

    expect(
      () => new SqliteSyncStorage(file.open(), [...MIGRATIONS, failsHalfway]),
    ).toThrow("disk full");

    const db = file.open();
    expect(schemaVersion(db)).toBe(MIGRATIONS.length);
    expect(tableExists(db, "half_done")).toBe(false);

    const store = storeOver(
      new SqliteSyncStorage(db, [...MIGRATIONS, addWrittenAt]),
    );
    expect(schemaVersion(db)).toBe(MIGRATIONS.length + 1);
    expect(store.cacheGet("motivation")).toEqual(motivation);
  });

  it("refuses a database written by a newer build and leaves it unchanged", async () => {
    writeWithShippedSchema();
    const newerBuild = [...MIGRATIONS, addWrittenAt];
    new SqliteSyncStorage(file.open(), newerBuild);

    expect(() => new SqliteSyncStorage(file.open())).toThrow(SchemaTooNewError);

    const db = file.open();
    const store = storeOver(new SqliteSyncStorage(db, newerBuild));
    expect(schemaVersion(db)).toBe(newerBuild.length);
    expect(store.cacheGet("motivation")).toEqual(motivation);
    expect(await store.drainOutbox()).toEqual([
      sessionStarted,
      attemptRecorded,
    ]);
  });

  it("rolls back a mid-quarantine crash so the next drain still delivers", () => {
    const directory = mkdtempSync(join(tmpdir(), "sightline-quarantine-"));
    const dbPath = join(directory, "sync.db");
    const outPath = join(directory, "out.json");
    const childPath = join(
      dirname(fileURLToPath(import.meta.url)),
      "crash-child.ts",
    );

    const viteNode = join(
      dirname(fileURLToPath(import.meta.url)),
      "../../../../../node_modules/vite-node/vite-node.mjs",
    );
    const crash = spawnSync(
      process.execPath,
      [viteNode, childPath, "crash-mid-quarantine", dbPath, outPath],
      { encoding: "utf8", cwd: join(dirname(fileURLToPath(import.meta.url)), "../../..") },
    );
    expect(crash.signal === "SIGKILL" || crash.status !== 0).toBe(true);

    const drain = spawnSync(
      process.execPath,
      [viteNode, childPath, "drain", dbPath, outPath],
      { encoding: "utf8", cwd: join(dirname(fileURLToPath(import.meta.url)), "../../..") },
    );
    expect(drain.status).toBe(0);
    const result = JSON.parse(readFileSync(outPath, "utf8")) as {
      types: string[];
      pendingAfter: number;
      quarantined: { reason: string }[];
    };
    expect(result.types).toEqual(["session_started", "song_progressed"]);
    expect(result.pendingAfter).toBe(0);
    expect(result.quarantined).toHaveLength(1);
    expect(result.quarantined[0]?.reason).toBe("invalid_json");

    rmSync(directory, { recursive: true, force: true });
  });

  it("fails open when quarantine is not transactional (mutant smoke)", () => {
    const db = file.open();
    const storage = new SqliteSyncStorage(db);
    const store = storeOver(storage);
    store.enqueue(sessionStarted);
    storage.appendOutbox("{not json");
    store.enqueue(songProgressed);

    const source = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "sqlite-sync-storage.ts"),
      "utf8",
    );
    expect(source).toMatch(
      /quarantineOutbox[\s\S]*withTransactionSync[\s\S]*INSERT INTO outbox_quarantine[\s\S]*DELETE FROM outbox/,
    );

    // Without the transaction wrapper, a crash between INSERT and DELETE leaves
    // the same seq in both tables. Simulate that residue and prove drain breaks.
    db.execSync("BEGIN");
    db.runSync(
      `INSERT INTO outbox_quarantine (seq, event_id, payload, reason)
       SELECT seq, event_id, payload, 'invalid_json' FROM outbox WHERE payload = ?`,
      ["{not json"],
    );
    // Leave the corrupt row in outbox too (as a non-transactional crash would).
    db.execSync("COMMIT");

    expect(() => storage.quarantineOutbox(2, "invalid_json")).toThrow(
      /UNIQUE constraint failed: outbox_quarantine\.seq/,
    );
  });
});
