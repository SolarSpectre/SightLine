import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { STORAGE_KINDS, type StorageFixture } from "./test-support";

for (const kind of STORAGE_KINDS) {
  describe.skipIf(!kind.available)(`${kind.name} SyncStorage`, () => {
    let fixture: StorageFixture;

    beforeEach(() => {
      fixture = kind.create();
    });

    afterEach(() => {
      fixture.cleanup();
    });

    it("stores cache text verbatim under its key", () => {
      const storage = fixture.reopen();
      const text = 'line one\nline "two" 🌙 \\ end';
      storage.writeCache("a", text);
      storage.writeCache("b", "");

      const reopened = fixture.reopen();
      expect(reopened.readCache("a")).toBe(text);
      expect(reopened.readCache("b")).toBe("");
      expect(reopened.readCache("c")).toBeNull();
    });

    it("lists pending rows oldest first, each with its own seq and event id", () => {
      const storage = fixture.reopen();
      ["first", "second", "third"].forEach((payload) =>
        storage.appendOutbox(payload),
      );

      const rows = fixture.reopen().pendingOutbox();

      expect(rows.map((row) => row.payload)).toEqual([
        "first",
        "second",
        "third",
      ]);
      const seqs = rows.map((row) => row.seq);
      expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
      expect(new Set(seqs).size).toBe(3);
      expect(new Set(rows.map((row) => row.eventId)).size).toBe(3);
    });

    it("acks rows up to a seq, keeps later rows, and can repeat the ack", () => {
      const storage = fixture.reopen();
      ["first", "second", "third"].forEach((payload) =>
        storage.appendOutbox(payload),
      );
      const [, second, third] = storage.pendingOutbox();
      if (second === undefined) {
        throw new Error("expected three pending rows");
      }

      storage.ackOutboxThrough(second.seq);
      storage.ackOutboxThrough(second.seq);

      expect(fixture.reopen().pendingOutbox()).toEqual([third]);
    });

    it("never reuses a seq or an event id after acks and restarts", () => {
      const seen: { seq: number; eventId: string }[] = [];
      for (let round = 0; round < 3; round += 1) {
        const storage = fixture.reopen();
        storage.appendOutbox(`round ${round}`);
        const rows = storage.pendingOutbox();
        seen.push(...rows);
        const last = rows.at(-1);
        if (last !== undefined) {
          storage.ackOutboxThrough(last.seq);
        }
      }

      const seqs = seen.map((row) => row.seq);
      expect(seqs).toEqual([...new Set(seqs)].sort((a, b) => a - b));
      expect(seqs).toHaveLength(3);
      expect(new Set(seen.map((row) => row.eventId)).size).toBe(3);
    });

    it("quarantines one row and keeps the others pending in order", () => {
      const storage = fixture.reopen();
      ["first", "second", "third"].forEach((payload) =>
        storage.appendOutbox(payload),
      );
      const [first, second, third] = storage.pendingOutbox();
      if (second === undefined) {
        throw new Error("expected three pending rows");
      }

      storage.quarantineOutbox(second.seq, "bad");
      storage.quarantineOutbox(second.seq, "bad again");
      storage.quarantineOutbox(second.seq + 1000, "no such row");

      const reopened = fixture.reopen();
      expect(reopened.pendingOutbox()).toEqual([first, third]);
      expect(reopened.quarantinedOutbox()).toEqual([
        { ...second, reason: "bad" },
      ]);
    });
  });
}
