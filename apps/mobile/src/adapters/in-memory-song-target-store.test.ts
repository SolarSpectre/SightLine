import { describe, expect, it } from "vitest";
import { asISODateTime, type SpotifyTrackMeta } from "../domain";
import { InMemoryMotivationLedger } from "./in-memory-motivation-ledger";
import { InMemorySongTargetStore } from "./in-memory-song-target-store";

function track(
  id: string,
  overrides: Partial<SpotifyTrackMeta> = {},
): SpotifyTrackMeta {
  return {
    spotifyTrackId: id,
    uri: `spotify:track:${id}`,
    title: `Title ${id}`,
    artists: ["Artist"],
    durationMs: 180_000,
    ...overrides,
  };
}

function storeWithLedger() {
  const ledger = new InMemoryMotivationLedger({ today: "2026-12-04" });
  const store = new InMemorySongTargetStore({
    progressOf: (id) => ledger.songProgress(id),
  });
  const progress = (songTargetId: string, delta: number) =>
    ledger.apply({
      type: "song_progressed",
      songTargetId,
      delta,
      at: asISODateTime("2026-12-04T12:00:00.000Z"),
    });
  return { store, progress };
}

describe("InMemorySongTargetStore", () => {
  it("returns an upserted track with its source, zero progress, and queued status", () => {
    const { store } = storeWithLedger();
    store.upsertFromSpotify([track("a")], { kind: "liked" });

    const got = store.get("a");
    expect(got).toMatchObject({
      ...track("a"),
      source: "liked",
      completionRatio: 0,
      practiceStatus: "queued",
    });
    expect(got?.updatedAt).toEqual(expect.any(String));
    expect(store.list()).toHaveLength(1);
  });

  it("leaves the same list after the same upsert runs twice", () => {
    const { store } = storeWithLedger();
    store.upsertFromSpotify([track("a"), track("b")], { kind: "liked" });
    store.upsertFromSpotify([track("a"), track("b")], { kind: "liked" });

    expect(store.list().map((t) => t.spotifyTrackId)).toEqual(["a", "b"]);
  });

  it("updates title and source on re-import and keeps the list position", () => {
    const { store } = storeWithLedger();
    store.upsertFromSpotify([track("a"), track("b")], { kind: "liked" });
    store.upsertFromSpotify([track("a", { title: "Renamed" })], {
      kind: "playlist",
      playlistId: "p1",
    });

    const [first] = store.list();
    expect(first).toMatchObject({
      spotifyTrackId: "a",
      title: "Renamed",
      source: "playlist",
      playlistId: "p1",
    });
  });

  it("keeps image, key, and tempo when a later import omits them", () => {
    const { store } = storeWithLedger();
    store.upsertFromSpotify(
      [
        track("a", {
          imageUrl: "https://i.scdn.co/image/a",
          key: { pitchClass: 7, mode: "major" },
          tempoBpm: 96,
        }),
      ],
      { kind: "liked" },
    );
    store.upsertFromSpotify([track("a", { title: "Live" })], { kind: "liked" });

    expect(store.get("a")).toMatchObject({
      title: "Live",
      imageUrl: "https://i.scdn.co/image/a",
      key: { pitchClass: 7, mode: "major" },
      tempoBpm: 96,
    });
  });

  it("reads progress from the ledger with no store call in between", () => {
    const { store, progress } = storeWithLedger();
    store.upsertFromSpotify([track("a")], { kind: "liked" });

    progress("a", 0.4);
    expect(store.get("a")).toMatchObject({
      completionRatio: 0.4,
      practiceStatus: "active",
    });

    progress("a", 0.6);
    expect(store.get("a")).toMatchObject({
      completionRatio: 1,
      practiceStatus: "finished",
    });
  });

  it("keeps a track's progress after it is re-imported from another source", () => {
    const { store, progress } = storeWithLedger();
    store.upsertFromSpotify([track("a")], { kind: "liked" });
    progress("a", 0.5);
    store.upsertFromSpotify([track("a")], {
      kind: "playlist",
      playlistId: "p",
    });

    expect(store.get("a")?.completionRatio).toBe(0.5);
  });

  it("returns undefined for an unknown id and hands out copies", () => {
    const { store } = storeWithLedger();
    store.upsertFromSpotify([track("a")], { kind: "liked" });

    expect(store.get("missing")).toBeUndefined();
    const listed = store.list()[0]!;
    listed.title = "Mutated";
    listed.artists.push("Intruder");

    expect(store.list()[0]).toMatchObject({
      title: "Title a",
      artists: ["Artist"],
    });
  });
});
