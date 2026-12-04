import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MotivationState } from "../../domain";
import { InMemorySyncTransport } from "./in-memory-sync-transport";
import {
  MIGRATIONS,
  SHIPPED_V1_SQL,
  SchemaTooNewError,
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
  sqliteAvailable,
} from "./test-support";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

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

  it("pins the shipped v1 DDL so edits to MIGRATIONS[0] fail this suite", () => {
    expect(SHIPPED_V1_SQL).toContain("CREATE TABLE cache");
    expect(SHIPPED_V1_SQL).toContain("CREATE TABLE outbox");
    expect(SHIPPED_V1_SQL).toContain("CREATE TABLE outbox_quarantine");
    expect(SHIPPED_V1_SQL).toContain("randomblob(16)");
    const source = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "sqlite-migrations.ts"),
      "utf8",
    );
    expect(source).toContain(SHIPPED_V1_SQL);
    expect(MIGRATIONS).toHaveLength(1);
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
});
