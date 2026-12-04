export type SqlValue = string | number | null;

/**
 * The part of expo-sqlite's `SQLiteDatabase` that the sync storage calls.
 * An expo-sqlite database satisfies it as is. Tests wrap `node:sqlite` in it.
 */
export interface SqliteDatabase {
  execSync(source: string): void;
  runSync(source: string, params: SqlValue[]): unknown;
  getAllSync<Row>(source: string, params: SqlValue[]): Row[];
  withTransactionSync(task: () => void): void;
}

export type Migration = (db: SqliteDatabase) => void;

/** Schema version 1 DDL. */
export const SHIPPED_V1_SQL = `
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

/** Migration at index `i` moves the database to version `i + 1`. */
export const MIGRATIONS: readonly Migration[] = [
  (db) => db.execSync(SHIPPED_V1_SQL),
];

/** The database was written by a newer app build than the one reading it. */
export class SchemaTooNewError extends Error {
  constructor(
    readonly databaseVersion: number,
    readonly supportedVersion: number,
  ) {
    super(
      `sync database is at schema version ${databaseVersion}, but this build supports up to ${supportedVersion}`,
    );
    this.name = "SchemaTooNewError";
  }
}

/** `PRAGMA user_version` is negative or not an integer. */
export class SchemaCorruptError extends Error {
  constructor(readonly databaseVersion: number) {
    super(
      `sync database has corrupt schema version ${databaseVersion}; expected an integer >= 0`,
    );
    this.name = "SchemaCorruptError";
  }
}

export function schemaVersion(db: SqliteDatabase): number {
  const rows = db.getAllSync<{ user_version: number }>(
    "PRAGMA user_version",
    [],
  );
  return rows[0]?.user_version ?? 0;
}

/**
 * Runs the migrations that the database has not seen yet. Each migration
 * commits together with its version number, so a migration that fails or is
 * interrupted leaves the previous version intact and runs again next time.
 */
export function migrate(
  db: SqliteDatabase,
  migrations: readonly Migration[],
): void {
  const current = schemaVersion(db);
  if (!Number.isInteger(current) || current < 0) {
    throw new SchemaCorruptError(current);
  }
  if (current > migrations.length) {
    throw new SchemaTooNewError(current, migrations.length);
  }
  for (let index = current; index < migrations.length; index += 1) {
    const migration = migrations[index]!;
    const version = index + 1;
    db.withTransactionSync(() => {
      migration(db);
      db.execSync(`PRAGMA user_version = ${version}`);
    });
  }
}
