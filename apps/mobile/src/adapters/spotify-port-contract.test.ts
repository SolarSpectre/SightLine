import { describe, expect, it } from "vitest";
import type { SpotifyPort } from "../ports";
import { DEMO_SPOTIFY_LIBRARY, FakeSpotifyPort } from "./fake-spotify-port";
import {
  buildLivePort,
  failureOf,
  libraryApi,
  tokenGrant,
} from "./spotify/test-support";

const ports: [string, () => SpotifyPort][] = [
  ["FakeSpotifyPort", () => new FakeSpotifyPort()],
  [
    "live Web API port",
    () =>
      buildLivePort({
        tokens: null,
        token: () => tokenGrant(),
        api: libraryApi(DEMO_SPOTIFY_LIBRARY),
      }).port,
  ],
];

describe.each(ports)("SpotifyPort contract: %s", (_name, makePort) => {
  it("rejects metadata calls with not_authorized before authorize()", async () => {
    const port = makePort();

    expect(await port.isAuthorized()).toBe(false);
    expect(await failureOf(port.fetchLiked(5))).toEqual({
      kind: "not_authorized",
    });
    expect(await failureOf(port.listPlaylists())).toEqual({
      kind: "not_authorized",
    });
  });

  it("returns at most `limit` liked tracks, each with an id and a uri", async () => {
    const port = makePort();
    await port.authorize();

    const tracks = await port.fetchLiked(3);

    expect(tracks).toHaveLength(3);
    for (const track of tracks) {
      expect(track.spotifyTrackId).not.toBe("");
      expect(track.uri).toBe(`spotify:track:${track.spotifyTrackId}`);
    }
  });

  it("opens every listed playlist and rejects an unknown one with not_found", async () => {
    const port = makePort();
    await port.authorize();

    const playlists = await port.listPlaylists();

    expect(playlists.length).toBeGreaterThan(0);
    for (const playlist of playlists) {
      const tracks = await port.fetchPlaylistTracks(playlist.playlistId);
      expect(tracks).toHaveLength(playlist.trackCount);
    }
    expect(
      await failureOf(port.fetchPlaylistTracks("no-such-playlist")),
    ).toEqual({
      kind: "not_found",
    });
  });

  it("is no longer authorized after disconnect()", async () => {
    const port = makePort();
    await port.authorize();

    await port.disconnect();

    expect(await port.isAuthorized()).toBe(false);
  });
});
