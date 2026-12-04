import type { OutboxRow, QuarantinedOutboxRow, SyncStorage } from "../../ports";
import {
  MIGRATIONS,
  migrate,
  type Migration,
  type SqliteDatabase,
} from "./sqlite-migrations";

/**
 * SyncStorage in a SQLite database. Construction migrates the database, so
 * an instance always sees the current schema.
 */
export class SqliteSyncStorage implements SyncStorage {
  readonly sharedDrainKey: string;

  constructor(
    private readonly db: SqliteDatabase,
    migrations: readonly Migration[] = MIGRATIONS,
    sharedDrainKey = "sqlite:default",
  ) {
    this.sharedDrainKey = sharedDrainKey;
    migrate(db, migrations);
  }

  readCache(key: string): string | null {
    const rows = this.db.getAllSync<{ value: string }>(
      "SELECT value FROM cache WHERE key = ?",
      [key],
    );
    return rows[0]?.value ?? null;
  }

  writeCache(key: string, value: string): void {
    this.db.runSync(
      `INSERT INTO cache (key, value) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
      [key, value],
    );
  }

  appendOutbox(payload: string): void {
    this.db.runSync("INSERT INTO outbox (payload) VALUES (?)", [payload]);
  }

  pendingOutbox(): OutboxRow[] {
    return this.db.getAllSync<OutboxRow>(
      "SELECT seq, event_id AS eventId, payload FROM outbox ORDER BY seq",
      [],
    );
  }

  ackOutboxThrough(throughSeq: number): void {
    this.db.runSync("DELETE FROM outbox WHERE seq <= ?", [throughSeq]);
  }

  quarantineOutbox(seq: number, reason: string): void {
    this.db.withTransactionSync(() => {
      this.db.runSync(
        `INSERT INTO outbox_quarantine (seq, event_id, payload, reason)
         SELECT seq, event_id, payload, ? FROM outbox WHERE seq = ?`,
        [reason, seq],
      );
      this.db.runSync("DELETE FROM outbox WHERE seq = ?", [seq]);
    });
  }

  quarantinedOutbox(): QuarantinedOutboxRow[] {
    return this.db.getAllSync<QuarantinedOutboxRow>(
      `SELECT seq, event_id AS eventId, payload, reason
       FROM outbox_quarantine ORDER BY seq`,
      [],
    );
  }
}
