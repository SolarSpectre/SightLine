import { openDatabaseSync } from "expo-sqlite";
import { SqliteSyncStorage } from "./sqlite-sync-storage";

/** Opens the on-device sync database with WAL journaling. */
export function openExpoSqliteSyncStorage(
  databaseName = "sightline-sync.db",
): SqliteSyncStorage {
  const db = openDatabaseSync(databaseName);
  db.execSync("PRAGMA journal_mode = WAL;");
  return new SqliteSyncStorage(db, undefined, `sqlite:${databaseName}`);
}
