import { describe, expect, it } from "vitest";
import { StorageSyncStore } from "../adapters";
import { InMemorySyncStorage } from "../adapters/sync-store/in-memory-sync-storage";
import { StubSyncTransport } from "../adapters/sync-store/stub-sync-transport";
import {
  createAppServices,
  isOnboardingComplete,
  markOnboardingComplete,
} from "./create-app-services";

describe("createAppServices persistence", () => {
  it("rehydrates learner, motivation, and outbox across a DI restart", async () => {
    const storage = new InMemorySyncStorage();
    const transport = new StubSyncTransport();
    const syncStore = new StorageSyncStore({ storage, transport });

    let now = Date.parse("2026-04-04T12:00:00.000Z");
    const first = createAppServices({
      syncStore,
      today: "2026-04-04",
      defaultDrillCount: 2,
      now: () => new Date(now),
    });

    first.learner.setInstrument("voice");
    markOnboardingComplete(first.sync);

    const session = await first.engine.startSession({
      instrument: "voice",
      mode: "sight_reading",
      minutes: 2,
    });
    const drill = session.planned[0]!;
    now += 45_000;
    await first.engine.submitAttempt({
      drillId: drill.drillId,
      result: "hit",
      raw: { kind: "manual", choice: "hit" },
    });
    while (
      first.engine.current() &&
      first.engine.current()!.index < first.engine.current()!.planned.length
    ) {
      const cur = first.engine.current()!;
      const d = cur.planned[cur.index]!;
      await first.engine.submitAttempt({
        drillId: d.drillId,
        result: "miss",
        raw: { kind: "manual", choice: "miss" },
      });
    }
    now += 45_000;
    await first.engine.endSession();

    const pendingBefore = storage.pendingOutbox().length;
    expect(pendingBefore).toBeGreaterThan(0);
    expect(first.ledger.today().completedMinutes).toBeGreaterThan(0);
    expect(first.learner.get().instrument).toBe("voice");

    const second = createAppServices({
      syncStore: new StorageSyncStore({ storage, transport }),
      today: "2026-04-04",
      now: () => new Date(now),
    });

    expect(isOnboardingComplete(second.sync)).toBe(true);
    expect(second.learner.get().instrument).toBe("voice");
    expect(second.learner.get().estimates.length).toBeGreaterThan(0);
    expect(second.ledger.today().completedMinutes).toBe(
      first.ledger.today().completedMinutes,
    );
    expect(second.ledger.streak()).toEqual(first.ledger.streak());
    expect(storage.pendingOutbox().length).toBe(pendingBefore);
  });

  it("rehydrates imported songs and song progress across a DI restart", async () => {
    const storage = new InMemorySyncStorage();
    const transport = new StubSyncTransport();
    const syncStore = new StorageSyncStore({ storage, transport });

    const first = createAppServices({
      syncStore,
      today: "2026-12-04",
    });
    await first.spotify.port.authorize();
    const browsed = await first.importTargets.browse({ kind: "liked" });
    const [target] = first.importTargets.importPicked(browsed, [
      browsed.tracks[0]!.spotifyTrackId,
    ]);
    const songTargetId = target!.spotifyTrackId;

    await first.engine.startSession({
      instrument: "piano",
      mode: "song_linked",
      songTargetId,
      minutes: 1,
    });
    while (
      first.engine.current() &&
      first.engine.current()!.index < first.engine.current()!.planned.length
    ) {
      const cur = first.engine.current()!;
      await first.engine.submitAttempt({
        drillId: cur.planned[cur.index]!.drillId,
        result: "hit",
        raw: { kind: "manual", choice: "hit" },
      });
    }
    await first.engine.endSession();

    expect(first.songs.get(songTargetId)?.completionRatio).toBeGreaterThan(0);

    const second = createAppServices({
      syncStore: new StorageSyncStore({ storage, transport }),
      today: "2026-12-04",
    });

    expect(second.songs.list().map((t) => t.spotifyTrackId)).toEqual([
      songTargetId,
    ]);
    expect(second.songs.get(songTargetId)?.completionRatio).toBe(
      first.songs.get(songTargetId)?.completionRatio,
    );
    expect(second.songs.get(songTargetId)?.title).toBe(target!.title);
  });
});
