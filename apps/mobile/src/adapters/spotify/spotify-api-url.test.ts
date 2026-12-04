import { describe, expect, it } from "vitest";
import { isSpotifyApiUrl } from "./web-api-spotify-port";
import { SPOTIFY_API_BASE } from "./spotify-http";
import { buildLivePort, failureOf, page, wireTrack } from "./test-support";

function likedPage(ids: string[], next: string | null = null) {
  return page(
    ids.map((id) => ({ track: wireTrack(id) })),
    next,
  );
}

describe("isSpotifyApiUrl", () => {
  it("accepts https api.spotify.com /v1 paths with or without a trailing slash on the base", () => {
    expect(isSpotifyApiUrl(`${SPOTIFY_API_BASE}/me/tracks`)).toBe(true);
    expect(isSpotifyApiUrl("https://api.spotify.com/v1")).toBe(true);
    expect(isSpotifyApiUrl("https://api.spotify.com/v1/")).toBe(true);
  });

  it("rejects lookalike hosts that a trailing-slash-free startsWith would allow", () => {
    expect(
      isSpotifyApiUrl("https://api.spotify.com.evil.com/v1/me/tracks"),
    ).toBe(false);
    expect(isSpotifyApiUrl("https://evil.example/v1/me/tracks")).toBe(false);
    expect(isSpotifyApiUrl("http://api.spotify.com/v1/me/tracks")).toBe(false);
  });
});

describe("pagination next URL origin", () => {
  it("refuses a lookalike host next URL that starts with api.spotify.com", async () => {
    const lookalike =
      "https://api.spotify.com.evil.com/v1/me/tracks?offset=50";
    const { port, server } = buildLivePort({
      api: [likedPage(["a0"], lookalike)],
    });

    expect(await failureOf(port.fetchLiked(100))).toEqual({
      kind: "bad_response",
    });
    expect(server.requests.map((r) => r.url)).not.toContain(lookalike);
  });
});
