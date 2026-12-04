import { describe, expect, it } from "vitest";
import { StorageSyncStore } from "../adapters";
import { InMemorySyncStorage } from "../adapters/sync-store/in-memory-sync-storage";
import { StubSyncTransport } from "../adapters/sync-store/stub-sync-transport";
import { WebLocalStorageSyncStorage } from "../adapters/sync-store/web-local-storage-sync-storage";
import { InMemoryTokenStore } from "../adapters/spotify/token-store";
import { createWebApiSpotifyPort } from "../adapters/spotify/web-api-spotify-port";
import {
  createAppServices,
  isOnboardingComplete,
  markOnboardingComplete,
  mergeMotivationStates,
  mergeSongTargets,
  persistableSongTargets,
} from "./create-app-services";
import type { MotivationState, SongTarget } from "../domain";
import { initialMotivationState } from "../domain";

class MemStorage implements Storage {
  private readonly map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.map.set(key, String(value));
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
}

function webTab(
  shared: MemStorage,
  extra: Parameters<typeof createAppServices>[0] = {},
) {
  const syncStore = new StorageSyncStore({
    storage: new WebLocalStorageSyncStorage({
      store: shared as unknown as Storage,
    }),
    transport: new StubSyncTransport(),
  });
  return createAppServices({ today: "2026-12-04", syncStore, ...extra });
}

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

  it("keeps songs imported in another web tab when an older tab practices", async () => {
    const shared = new MemStorage();
    const older = webTab(shared);
    const newer = webTab(shared);

    await newer.spotify.port.authorize();
    const liked = await newer.importTargets.browse({ kind: "liked" });
    newer.importTargets.importPicked(
      liked,
      liked.tracks.slice(0, 2).map((t) => t.spotifyTrackId),
    );
    const diskBefore = (
      newer.sync.cacheGet<{ title: string }[]>("songTargets") ?? []
    ).map((t) => t.title);
    expect(diskBefore).toHaveLength(2);

    await older.engine.startSession({
      instrument: "piano",
      mode: "sight_reading",
      minutes: 1,
    });
    const drill = older.engine.current()!.planned[0]!;
    await older.engine.submitAttempt({
      drillId: drill.drillId,
      result: "hit",
      raw: { kind: "manual", choice: "hit" },
    });
    await older.engine.endSession();

    const diskAfter = (
      newer.sync.cacheGet<{ title: string }[]>("songTargets") ?? []
    ).map((t) => t.title);
    expect(diskAfter).toEqual(diskBefore);

    const reloaded = webTab(shared);
    expect(reloaded.songs.list().map((t) => t.title)).toEqual(diskBefore);
  });

  it("imports a blank Spotify name without poisoning practice persistence", async () => {
    const now = Date.parse("2026-12-04T12:00:00.000Z");
    const port = createWebApiSpotifyPort({
      clientId: "cid",
      redirectUri: "sightline://spotify-auth",
      tokenStore: new InMemoryTokenStore({
        accessToken: "a",
        refreshToken: "r",
        expiresAtMs: now + 3_600_000,
      }),
      authBrowser: {
        openAuthSession: async () => ({ kind: "cancelled" }),
      },
      pkceCrypto: {
        randomBytes: async (n) => new Uint8Array(n),
        sha256: async () => new Uint8Array(32),
      },
      now: () => now,
      sleep: async () => {},
      fetch: async (url) => ({
        status: 200,
        headers: { get: () => null },
        json: async () =>
          url.includes("/me/tracks")
            ? {
                items: [
                  {
                    track: {
                      type: "track",
                      id: "t1",
                      uri: "spotify:track:t1",
                      name: "Clair de Lune",
                      duration_ms: 300_000,
                      artists: [{ name: "Debussy" }],
                    },
                  },
                  {
                    track: {
                      type: "track",
                      id: "t2",
                      uri: "spotify:track:t2",
                      name: "",
                      duration_ms: 200_000,
                      artists: [{ name: "Unknown" }],
                    },
                  },
                ],
                next: null,
              }
            : { id: "me", items: [], next: null },
      }),
    });

    const shared = new MemStorage();
    const svc = webTab(shared, { spotify: { mode: "live", port } });
    const liked = await svc.importTargets.browse({ kind: "liked" });
    expect(liked.tracks.map((t) => t.title)).toEqual([
      "Clair de Lune",
      "Untitled track",
    ]);

    expect(() =>
      svc.importTargets.importPicked(liked, ["t1", "t2"]),
    ).not.toThrow();
    expect(svc.songs.list().map((t) => t.title)).toEqual([
      "Clair de Lune",
      "Untitled track",
    ]);

    await svc.engine.startSession({
      instrument: "piano",
      mode: "sight_reading",
      minutes: 1,
    });
    const drill = svc.engine.current()!.planned[0]!;
    await svc.engine.submitAttempt({
      drillId: drill.drillId,
      result: "hit",
      raw: { kind: "manual", choice: "hit" },
    });
    await svc.engine.endSession();
    expect(svc.engine.current()).toBeNull();
    expect(svc.songs.list()).toHaveLength(2);
  });

  it("mergeSongTargets keeps disk-only imports when local is empty", () => {
    const disk: SongTarget[] = [
      {
        spotifyTrackId: "a",
        title: "A",
        artists: [],
        durationMs: 1,
        source: "liked",
        practiceStatus: "queued",
        completionRatio: 0,
      },
    ];
    expect(mergeSongTargets(disk, []).map((s) => s.spotifyTrackId)).toEqual([
      "a",
    ]);
    expect(persistableSongTargets([{ ...disk[0]!, title: "" }])).toEqual([]);
    expect(
      persistableSongTargets([{ ...disk[0]!, durationMs: -1 }]),
    ).toEqual([]);
  });

  it("rejects negative duration at import so practice is not bricked", async () => {
    const now = Date.parse("2026-12-04T12:00:00.000Z");
    const port = createWebApiSpotifyPort({
      clientId: "cid",
      redirectUri: "sightline://spotify-auth",
      tokenStore: new InMemoryTokenStore({
        accessToken: "a",
        refreshToken: "r",
        expiresAtMs: now + 3_600_000,
      }),
      authBrowser: {
        openAuthSession: async () => ({ kind: "cancelled" }),
      },
      pkceCrypto: {
        randomBytes: async (n) => new Uint8Array(n),
        sha256: async () => new Uint8Array(32),
      },
      now: () => now,
      sleep: async () => {},
      fetch: async () => ({
        status: 200,
        headers: { get: () => null },
        json: async () => ({
          items: [
            {
              track: {
                type: "track",
                id: "t-neg",
                uri: "spotify:track:t-neg",
                name: "Valid Title",
                duration_ms: -1,
                artists: [{ name: "Artist" }],
                album: { images: [] },
              },
            },
            {
              track: {
                type: "track",
                id: "t-ok",
                uri: "spotify:track:t-ok",
                name: "Good Track",
                duration_ms: 180_000,
                artists: [{ name: "Artist" }],
                album: { images: [] },
              },
            },
          ],
          next: null,
        }),
      }),
    });

    const shared = new MemStorage();
    const svc = webTab(shared, { spotify: { mode: "live", port } });
    const liked = await svc.importTargets.browse({ kind: "liked" });
    expect(liked.tracks.map((t) => t.spotifyTrackId)).toEqual(["t-ok"]);

    expect(() =>
      svc.importTargets.importPicked(liked, ["t-ok"]),
    ).not.toThrow();

    await expect(
      svc.engine.startSession({
        instrument: "piano",
        mode: "sight_reading",
        minutes: 1,
      }),
    ).resolves.toBeTruthy();
    expect(svc.engine.current()).not.toBeNull();
  });

  it("keeps peer-tab song progress when an older tab imports", async () => {
    const shared = new MemStorage();
    const tab1 = webTab(shared);
    const tab2 = webTab(shared);

    await tab1.spotify.port.authorize();
    const b1 = await tab1.importTargets.browse({ kind: "liked" });
    tab1.importTargets.importPicked(b1, [b1.tracks[0]!.spotifyTrackId]);

    await tab2.spotify.port.authorize();
    const b2 = await tab2.importTargets.browse({ kind: "liked" });
    tab2.importTargets.importPicked(b2, [b2.tracks[1]!.spotifyTrackId]);
    const session = await tab2.engine.startSession({
      instrument: "voice",
      mode: "song_linked",
      songTargetId: b2.tracks[1]!.spotifyTrackId,
      minutes: 3,
    });
    for (const drill of session.planned) {
      await tab2.engine.submitAttempt({
        drillId: drill.drillId,
        result: "hit",
        raw: { kind: "manual", choice: "hit" },
      });
    }
    await tab2.engine.endSession();

    const progressOnDisk =
      webTab(shared).songs.get(b2.tracks[1]!.spotifyTrackId)?.completionRatio ??
      0;
    expect(progressOnDisk).toBeGreaterThan(0);

    tab1.importTargets.importPicked(b1, [b1.tracks[2]!.spotifyTrackId]);

    const after = webTab(shared);
    expect(after.ledger.songProgress(b2.tracks[1]!.spotifyTrackId)).toBe(
      progressOnDisk,
    );
    expect(after.songs.list().map((s) => s.spotifyTrackId)).toEqual(
      expect.arrayContaining([
        b1.tracks[0]!.spotifyTrackId,
        b2.tracks[1]!.spotifyTrackId,
        b1.tracks[2]!.spotifyTrackId,
      ]),
    );
  });

  it("mergeMotivationStates keeps the higher peer-tab song ratio", () => {
    const disk: MotivationState = {
      ...initialMotivationState("2026-12-04"),
      songCompletion: { "song-b": 0.25 },
    };
    const local: MotivationState = {
      ...initialMotivationState("2026-12-04"),
      songCompletion: { "song-a": 0.1 },
    };
    expect(mergeMotivationStates(disk, local).songCompletion).toEqual({
      "song-b": 0.25,
      "song-a": 0.1,
    });
  });
});
