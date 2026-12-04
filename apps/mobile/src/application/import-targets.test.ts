import { describe, expect, it } from "vitest";
import {
  DEMO_SPOTIFY_LIBRARY,
  FakeSpotifyPort,
  InMemorySongTargetStore,
} from "../adapters";
import { failureOf } from "../adapters/spotify/test-support";
import { createImportTargets } from "./import-targets";

async function setup() {
  const spotify = new FakeSpotifyPort();
  await spotify.authorize();
  const songs = new InMemorySongTargetStore({ progressOf: () => 0 });
  return {
    spotify,
    songs,
    importTargets: createImportTargets({ spotify, songs }),
  };
}

const [choirSet] = DEMO_SPOTIFY_LIBRARY.playlists.slice(1);

describe("createImportTargets", () => {
  it("browses liked tracks without storing anything", async () => {
    const { songs, importTargets } = await setup();

    const browsed = await importTargets.browse({ kind: "liked" });

    expect(browsed.tracks.map((t) => t.title)).toEqual(
      DEMO_SPOTIFY_LIBRARY.liked.map((t) => t.title),
    );
    expect(songs.list()).toEqual([]);
  });

  it("stores exactly the picked tracks with the browsed source and returns them", async () => {
    const { songs, importTargets } = await setup();
    const browsed = await importTargets.browse({ kind: "liked" });
    const [first, second] = browsed.tracks;

    const imported = importTargets.importPicked(browsed, [
      first!.spotifyTrackId,
      second!.spotifyTrackId,
      "not-in-browsed",
    ]);

    expect(imported.map((t) => t.spotifyTrackId)).toEqual([
      first!.spotifyTrackId,
      second!.spotifyTrackId,
    ]);
    expect(songs.list()).toEqual(imported);
    expect(imported.every((t) => t.source === "liked")).toBe(true);
  });

  it("stores a playlist import with its playlist id", async () => {
    const { songs, importTargets } = await setup();
    const source = {
      kind: "playlist" as const,
      playlistId: choirSet!.playlist.playlistId,
    };
    const browsed = await importTargets.browse(source);

    importTargets.importPicked(browsed, [browsed.tracks[0]!.spotifyTrackId]);

    expect(songs.list()[0]).toMatchObject({
      source: "playlist",
      playlistId: choirSet!.playlist.playlistId,
    });
  });

  it("passes the port's SpotifyError through and stores nothing", async () => {
    const { spotify, songs, importTargets } = await setup();
    spotify.failNext({ kind: "rate_limited", retryAfterMs: 30_000 });

    expect(await failureOf(importTargets.browse({ kind: "liked" }))).toEqual({
      kind: "rate_limited",
      retryAfterMs: 30_000,
    });
    expect(songs.list()).toEqual([]);
  });
});
