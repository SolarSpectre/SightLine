import { writeFileSync } from "node:fs";
import type { OutboxEntry } from "../../ports";
import { SqliteSyncStorage } from "./sqlite-sync-storage";
import { StorageSyncStore } from "./storage-sync-store";
import {
  openSqliteFile,
  sessionStarted,
  songProgressed,
} from "./test-support";

const modeArg = process.argv[2];
const dbPathArg = process.argv[3];
const outPathArg = process.argv[4];

if (modeArg === undefined || dbPathArg === undefined || outPathArg === undefined) {
  throw new Error("usage: crash-child <mode> <dbPath> <outPath>");
}

const mode: string = modeArg;
const dbPath: string = dbPathArg;
const outPath: string = outPathArg;

function record(payload: object) {
  writeFileSync(outPath, JSON.stringify(payload));
}

const db = openSqliteFile(dbPath);

if (mode === "crash-mid-quarantine") {
  const storage = new SqliteSyncStorage(db);
  const store = new StorageSyncStore({
    storage,
    transport: { async push() {} },
  });
  store.enqueue(sessionStarted);
  storage.appendOutbox("{not json");
  store.enqueue(songProgressed);
  const realRun = db.runSync.bind(db);
  db.runSync = (source, params) => {
    const result = realRun(source, params);
    if (source.includes("INSERT INTO outbox_quarantine")) {
      process.kill(process.pid, "SIGKILL");
    }
    return result;
  };
  await store.drainOutbox();
} else if (mode === "drain") {
  const storage = new SqliteSyncStorage(db);
  let sent: readonly OutboxEntry[] = [];
  const store = new StorageSyncStore({
    storage,
    transport: {
      async push(batch) {
        sent = batch;
      },
    },
  });
  await store.drainOutbox();
  record({
    ids: sent.map((e) => e.eventId),
    types: sent.map((e) => e.event.type),
    pendingAfter: storage.pendingOutbox().length,
    quarantined: storage.quarantinedOutbox(),
  });
} else {
  throw new Error(`unknown mode ${mode}`);
}
