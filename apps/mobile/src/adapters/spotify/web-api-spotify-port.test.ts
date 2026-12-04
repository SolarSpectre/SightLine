import { describe, expect, it } from "vitest";
import { DeepLinkPlayback } from "./deep-link-playback";
import { SPOTIFY_API_BASE } from "./spotify-http";
import {
  buildLivePort,
  CLOCK_START_MS,
  failureOf,
  formBody,
  page,
  queryParam,
  REDIRECT_URI,
  RFC7636_CHALLENGE,
  RFC7636_VERIFIER,
  spotifyErrorOf,
  stubBrowser,
  tokenGrant,
  wireTrack,
  type Reply,
} from "./test-support";

const LIKED_URL = `${SPOTIFY_API_BASE}/me/tracks`;

function likedPage(ids: string[], next: string | null = null): Reply {
  return page(
    ids.map((id) => ({ track: wireTrack(id) })),
    next,
  );
}

function ids(prefix: string, count: number, start = 0): string[] {
  return Array.from({ length: count }, (_, i) => `${prefix}${start + i}`);
}

function expiringTokens(secondsLeft: number) {
  return {
    accessToken: "access-1",
    refreshToken: "refresh-1",
    expiresAtMs: CLOCK_START_MS + secondsLeft * 1000,
  };
}

describe("authorize", () => {
  it("sends an S256 challenge to consent and exchanges the code with its verifier", async () => {
    const { browser, authUrls } = stubBrowser("approve");
    const { port, server } = buildLivePort({
      tokens: null,
      browser,
      token: [tokenGrant()],
      api: [likedPage(["t1"])],
    });

    await port.authorize();

    const authUrl = authUrls[0]!;
    expect(authUrl.startsWith("https://accounts.spotify.com/authorize?")).toBe(
      true,
    );
    expect(queryParam(authUrl, "code_challenge_method")).toBe("S256");
    expect(queryParam(authUrl, "code_challenge")).toBe(RFC7636_CHALLENGE);
    expect(queryParam(authUrl, "client_id")).toBe("client-123");
    expect(queryParam(authUrl, "redirect_uri")).toBe(REDIRECT_URI);
    expect(queryParam(authUrl, "response_type")).toBe("code");
    expect(queryParam(authUrl, "state")).toMatch(/^[A-Za-z0-9_-]{16,}$/);
    expect(queryParam(authUrl, "scope")?.split(" ").sort()).toEqual([
      "playlist-read-collaborative",
      "playlist-read-private",
      "user-library-read",
    ]);

    const [exchange] = server.tokenRequests();
    expect(exchange?.method).toBe("POST");
    expect(exchange?.headers).not.toHaveProperty("Authorization");
    expect(formBody(exchange!)).toEqual({
      grant_type: "authorization_code",
      code: "auth-code-1",
      redirect_uri: REDIRECT_URI,
      client_id: "client-123",
      code_verifier: RFC7636_VERIFIER,
    });
    expect(await port.isAuthorized()).toBe(true);

    await port.fetchLiked(1);
    expect(server.apiRequests()[0]?.headers.Authorization).toBe(
      "Bearer access-new",
    );
  });

  it("rejects auth_cancelled when the learner closes consent, keeping earlier tokens", async () => {
    const { port, server } = buildLivePort({
      browser: stubBrowser("cancel").browser,
      api: [likedPage(["t1"])],
    });

    expect(await failureOf(port.authorize())).toEqual({
      kind: "auth_cancelled",
    });
    expect(server.requests).toHaveLength(0);

    await port.fetchLiked(1);
    expect(server.apiRequests()[0]?.headers.Authorization).toBe(
      "Bearer access-1",
    );
  });

  it("treats a denied consent as cancelled", async () => {
    const { port } = buildLivePort({
      tokens: null,
      browser: stubBrowser("deny").browser,
    });

    expect(await failureOf(port.authorize())).toEqual({
      kind: "auth_cancelled",
    });
    expect(await port.isAuthorized()).toBe(false);
  });

  it("rejects a callback whose state differs from the issued one, without exchanging the code", async () => {
    const { port, server } = buildLivePort({
      tokens: null,
      browser: stubBrowser("wrong_state").browser,
    });

    expect(await failureOf(port.authorize())).toEqual({ kind: "auth_failed" });
    expect(server.tokenRequests()).toHaveLength(0);
    expect(await port.isAuthorized()).toBe(false);
  });

  it("rejects auth_failed when the code exchange is refused", async () => {
    const { port } = buildLivePort({
      tokens: null,
      token: [{ status: 400, json: { error: "invalid_request" } }],
    });

    expect(await failureOf(port.authorize())).toEqual({ kind: "auth_failed" });
    expect(await port.isAuthorized()).toBe(false);
  });

  it("forgets tokens on disconnect, and a second disconnect is harmless", async () => {
    const { port, server } = buildLivePort();

    await port.disconnect();

    expect(await port.isAuthorized()).toBe(false);
    expect(await failureOf(port.fetchLiked(5))).toEqual({
      kind: "not_authorized",
    });
    expect(server.requests).toHaveLength(0);
    await expect(port.disconnect()).resolves.toBeUndefined();
  });
});

describe("token refresh", () => {
  it("refreshes a token 30 seconds from expiry before calling the API", async () => {
    const { port, server } = buildLivePort({
      tokens: expiringTokens(30),
      token: [tokenGrant()],
      api: [likedPage(["t1"])],
    });

    await port.fetchLiked(1);

    expect(server.requests.map((r) => r.method)).toEqual(["POST", "GET"]);
    expect(formBody(server.tokenRequests()[0]!)).toEqual({
      grant_type: "refresh_token",
      refresh_token: "refresh-1",
      client_id: "client-123",
    });
    expect(server.apiRequests()[0]?.headers.Authorization).toBe(
      "Bearer access-new",
    );
  });

  it("does not refresh a fresh token", async () => {
    const { port, server } = buildLivePort({ api: [likedPage(["t1"])] });

    await port.fetchLiked(1);

    expect(server.tokenRequests()).toHaveLength(0);
  });

  it("refreshes once after an API 401 and resends with the new bearer", async () => {
    const { port, server } = buildLivePort({
      token: [tokenGrant()],
      api: [{ status: 401 }, likedPage(["t1"])],
    });

    expect(await port.fetchLiked(1)).toHaveLength(1);
    expect(server.apiRequests().map((r) => r.headers.Authorization)).toEqual([
      "Bearer access-1",
      "Bearer access-new",
    ]);
  });

  it("signs out when the refreshed token is rejected too", async () => {
    const { port, server } = buildLivePort({
      token: [tokenGrant()],
      api: [{ status: 401 }, { status: 401 }],
    });

    expect(await failureOf(port.fetchLiked(1))).toEqual({
      kind: "not_authorized",
    });
    expect(server.apiRequests()).toHaveLength(2);
    expect(await port.isAuthorized()).toBe(false);
  });

  it("shares one refresh between calls started together on an expired token", async () => {
    const { port, server } = buildLivePort({
      tokens: expiringTokens(0),
      token: [tokenGrant()],
      api: (request) =>
        request.url.endsWith("/me")
          ? { status: 200, json: { id: "me" } }
          : page([]),
    });

    await Promise.all([port.listPlaylists(), port.fetchLiked(5)]);

    expect(server.tokenRequests()).toHaveLength(1);
  });

  it("uses a rotated refresh token on the next refresh", async () => {
    const { port, server, clock } = buildLivePort({
      tokens: expiringTokens(0),
      token: [tokenGrant({ refresh_token: "refresh-2" }), tokenGrant()],
      api: [likedPage(["t1"]), likedPage(["t1"])],
    });

    await port.fetchLiked(1);
    await clock.sleep(3_600_000);
    await port.fetchLiked(1);

    expect(formBody(server.tokenRequests()[1]!).refresh_token).toBe(
      "refresh-2",
    );
  });

  it("keeps the old refresh token when the grant omits one", async () => {
    const { port, server, clock } = buildLivePort({
      tokens: expiringTokens(0),
      token: [tokenGrant({ refresh_token: undefined }), tokenGrant()],
      api: [likedPage(["t1"]), likedPage(["t1"])],
    });

    await port.fetchLiked(1);
    await clock.sleep(3_600_000);
    await port.fetchLiked(1);

    expect(formBody(server.tokenRequests()[1]!).refresh_token).toBe(
      "refresh-1",
    );
  });

  it("signs out on invalid_grant", async () => {
    const { port } = buildLivePort({
      tokens: expiringTokens(0),
      token: [{ status: 400, json: { error: "invalid_grant" } }],
    });

    expect(await failureOf(port.fetchLiked(1))).toEqual({
      kind: "not_authorized",
    });
    expect(await port.isAuthorized()).toBe(false);
  });

  it("stays signed in when the refresh fails offline or on a Spotify outage", async () => {
    const { port } = buildLivePort({
      tokens: expiringTokens(0),
      token: [{ networkError: true }, { status: 503 }],
    });

    expect(await failureOf(port.fetchLiked(1))).toEqual({ kind: "network" });
    expect(await failureOf(port.fetchLiked(1))).toEqual({
      kind: "unavailable",
    });
    expect(await port.isAuthorized()).toBe(true);
  });
});

describe("pagination", () => {
  it("follows next pages in order and returns exactly the requested count", async () => {
    const { port, server } = buildLivePort({
      api: [
        likedPage(ids("a", 50), `${LIKED_URL}?offset=50&limit=50`),
        likedPage(ids("a", 50, 50), `${LIKED_URL}?offset=100&limit=50`),
        likedPage(ids("a", 50, 100), `${LIKED_URL}?offset=150&limit=50`),
      ],
    });

    const tracks = await port.fetchLiked(120);

    expect(server.apiRequests().map((r) => r.url)).toEqual([
      `${LIKED_URL}?limit=50`,
      `${LIKED_URL}?offset=50&limit=50`,
      `${LIKED_URL}?offset=100&limit=50`,
    ]);
    expect(tracks.map((t) => t.spotifyTrackId)).toEqual(ids("a", 120));
  });

  it("asks for a small page and stops once it has enough", async () => {
    const { port, server } = buildLivePort({
      api: [likedPage(ids("a", 10), `${LIKED_URL}?offset=10&limit=10`)],
    });

    expect(await port.fetchLiked(10)).toHaveLength(10);
    expect(server.apiRequests().map((r) => r.url)).toEqual([
      `${LIKED_URL}?limit=10`,
    ]);
  });

  it("returns nothing and sends nothing for a zero limit", async () => {
    const { port, server } = buildLivePort();

    expect(await port.fetchLiked(0)).toEqual([]);
    expect(server.requests).toHaveLength(0);
  });

  it("keeps paging when filtered entries leave a page short", async () => {
    const localFiles = ids("local", 10).map((id) => ({
      track: wireTrack(id, { is_local: true }),
    }));
    const { port } = buildLivePort({
      api: [
        page(
          [
            ...ids("a", 40).map((id) => ({ track: wireTrack(id) })),
            ...localFiles,
          ],
          `${LIKED_URL}?offset=50`,
        ),
        likedPage(ids("a", 50, 40)),
      ],
    });

    const tracks = await port.fetchLiked(50);

    expect(tracks.map((t) => t.spotifyTrackId)).toEqual(ids("a", 50));
  });

  it("stops cleanly when Spotify repeats a next URL", async () => {
    const loop = `${LIKED_URL}?offset=50`;
    const { port, server } = buildLivePort({
      api: [likedPage(["a0"], loop), likedPage(["a1"], loop)],
    });

    expect((await port.fetchLiked(100)).map((t) => t.spotifyTrackId)).toEqual([
      "a0",
      "a1",
    ]);
    expect(server.apiRequests()).toHaveLength(2);
  });

  it("gives up after 20 pages that yield nothing", async () => {
    let n = 0;
    const { port, server } = buildLivePort({
      api: () => page([], `${LIKED_URL}?offset=${++n}`),
    });

    expect(await port.fetchLiked(50)).toEqual([]);
    expect(server.apiRequests()).toHaveLength(20);
  });

  it("reads playlist items from /items and caps at 500 tracks", async () => {
    let n = 0;
    const { port, server } = buildLivePort({
      api: () => {
        const start = n * 50;
        n += 1;
        return page(
          ids("p", 50, start).map((id) => ({ item: wireTrack(id) })),
          `${SPOTIFY_API_BASE}/playlists/pl%201/items?offset=${start + 50}`,
        );
      },
    });

    const tracks = await port.fetchPlaylistTracks("pl 1");

    expect(server.apiRequests()[0]?.url).toBe(
      `${SPOTIFY_API_BASE}/playlists/pl%201/items?limit=50`,
    );
    expect(server.apiRequests()).toHaveLength(10);
    expect(tracks).toHaveLength(500);
  });

  it("drops local files, episodes, removed items, and repeats from a playlist", async () => {
    const { port } = buildLivePort({
      api: [
        page([
          { item: wireTrack("t1") },
          { item: wireTrack("local"), is_local: true },
          {
            item: {
              type: "episode",
              id: "ep1",
              uri: "spotify:episode:ep1",
              name: "Podcast",
              duration_ms: 1,
            },
          },
          { item: null },
          { item: wireTrack("t1") },
          { item: wireTrack("t2") },
        ]),
      ],
    });

    const tracks = await port.fetchPlaylistTracks("p");

    expect(tracks.map((t) => t.spotifyTrackId)).toEqual(["t1", "t2"]);
  });

  it("maps a legacy `track` entry the same as an `item` entry", async () => {
    const { port } = buildLivePort({
      api: [
        page([{ item: wireTrack("t1") }]),
        page([{ track: wireTrack("t1") }]),
      ],
    });

    const viaItem = await port.fetchPlaylistTracks("p");
    const viaTrack = await port.fetchPlaylistTracks("p");

    expect(viaTrack).toEqual(viaItem);
    expect(viaItem).toHaveLength(1);
  });

  it("refuses to send the bearer token to a next URL on another origin", async () => {
    const foreign = "https://evil.example/v1/me/tracks?offset=50";
    const { port, server } = buildLivePort({
      api: [likedPage(["a0"], foreign)],
    });

    expect(await failureOf(port.fetchLiked(100))).toEqual({
      kind: "bad_response",
    });
    expect(server.requests.map((r) => r.url)).not.toContain(foreign);
  });

  it("lists owned and collaborative playlists and leaves out followed ones", async () => {
    const { port, server } = buildLivePort({
      api: [
        { status: 200, json: { id: "me" } },
        page([
          {
            id: "mine",
            name: "Warmups",
            owner: { id: "me" },
            collaborative: false,
            items: { total: 12 },
            images: [],
          },
          {
            id: "shared",
            name: "Band",
            owner: { id: "friend" },
            collaborative: true,
            tracks: { total: 3 },
          },
          {
            id: "followed",
            name: "Top 50",
            owner: { id: "spotify" },
            collaborative: false,
          },
        ]),
      ],
    });

    expect(await port.listPlaylists()).toEqual([
      { playlistId: "mine", name: "Warmups", trackCount: 12 },
      { playlistId: "shared", name: "Band", trackCount: 3 },
    ]);
    expect(server.apiRequests().map((r) => r.url)).toEqual([
      `${SPOTIFY_API_BASE}/me`,
      `${SPOTIFY_API_BASE}/me/playlists?limit=50`,
    ]);
  });
});

describe("rate limiting and backoff", () => {
  it("waits for a numeric Retry-After and then succeeds", async () => {
    const { port, clock } = buildLivePort({
      api: [
        { status: 429, headers: { "Retry-After": "2" } },
        likedPage(["t1"]),
      ],
    });

    expect(await port.fetchLiked(1)).toHaveLength(1);
    expect(clock.waits).toEqual([2000]);
  });

  it("waits until an HTTP-date Retry-After", async () => {
    const retryAt = new Date(CLOCK_START_MS + 4000).toUTCString();
    const { port, clock } = buildLivePort({
      api: [
        { status: 429, headers: { "retry-after": retryAt } },
        likedPage(["t1"]),
      ],
    });

    await port.fetchLiked(1);

    expect(clock.waits).toEqual([4000]);
  });

  it("waits one second when Retry-After is missing", async () => {
    const { port, clock } = buildLivePort({
      api: [{ status: 429 }, likedPage(["t1"])],
    });

    await port.fetchLiked(1);

    expect(clock.waits).toEqual([1000]);
  });

  it("hands a long Retry-After to the caller instead of hanging", async () => {
    const { port, clock } = buildLivePort({
      api: [{ status: 429, headers: { "Retry-After": "120" } }],
    });

    expect(await failureOf(port.fetchLiked(1))).toEqual({
      kind: "rate_limited",
      retryAfterMs: 120_000,
    });
    expect(clock.waits).toEqual([]);
  });

  it("gives up after three rate-limited retries", async () => {
    const limited: Reply = { status: 429, headers: { "Retry-After": "1" } };
    const { port, server, clock } = buildLivePort({
      api: [limited, limited, limited, limited],
    });

    expect(await failureOf(port.fetchLiked(1))).toEqual({
      kind: "rate_limited",
      retryAfterMs: 1000,
    });
    expect(clock.waits).toEqual([1000, 1000, 1000]);
    expect(server.apiRequests()).toHaveLength(4);
  });

  it("fails fast on the Development Mode quota without waiting", async () => {
    const { port, server, clock } = buildLivePort({
      api: [
        {
          status: 429,
          headers: { "Retry-After": "1" },
          json: {
            error: {
              status: 429,
              message: "Quota exceeded",
              reason: "QUOTA_EXCEEDED",
            },
          },
        },
      ],
    });

    expect(await failureOf(port.fetchLiked(1))).toEqual({
      kind: "quota_exceeded",
    });
    expect(server.apiRequests()).toHaveLength(1);
    expect(clock.waits).toEqual([]);
  });

  it("backs off 500 then 1000 ms across Spotify outages", async () => {
    const { port, clock } = buildLivePort({
      api: [{ status: 503 }, { status: 503 }, likedPage(["t1"])],
    });

    expect(await port.fetchLiked(1)).toHaveLength(1);
    expect(clock.waits).toEqual([500, 1000]);
  });

  it("reports unavailable after four 5xx responses, with no raw status", async () => {
    const { port } = buildLivePort({
      api: [{ status: 503 }, { status: 502 }, { status: 500 }, { status: 504 }],
    });

    expect(await failureOf(port.fetchLiked(1))).toEqual({
      kind: "unavailable",
    });
  });

  it("reports network after four failed fetches with exponential waits", async () => {
    const offline: Reply = { networkError: true };
    const { port, clock } = buildLivePort({
      api: [offline, offline, offline, offline],
    });

    expect(await failureOf(port.fetchLiked(1))).toEqual({ kind: "network" });
    expect(clock.waits).toEqual([500, 1000, 2000]);
  });
});

describe("error mapping", () => {
  it.each([
    { label: "403", reply: { status: 403 }, kind: "forbidden" },
    { label: "404", reply: { status: 404 }, kind: "not_found" },
    { label: "418", reply: { status: 418 }, kind: "bad_response" },
    {
      label: "200 with no JSON body",
      reply: { status: 200 },
      kind: "bad_response",
    },
    {
      label: "200 without items",
      reply: { status: 200, json: { next: null } },
      kind: "bad_response",
    },
  ] as const)("maps $label to $kind", async ({ reply, kind }) => {
    const { port } = buildLivePort({ api: [reply] });

    expect(await failureOf(port.fetchPlaylistTracks("p"))).toEqual({ kind });
  });

  it("never puts the access token in an error message", async () => {
    const { port } = buildLivePort({ api: [{ status: 403 }] });

    const error = await spotifyErrorOf(port.fetchLiked(1));

    expect(error.message).not.toContain("access-1");
  });

  it("maps a saved track to metadata with the smallest image at least 200 px wide", async () => {
    const { port } = buildLivePort({
      api: [
        page([
          {
            added_at: "2026-11-30T10:00:00Z",
            track: {
              type: "track",
              id: "4uLU6hMCjMI75M1A2tKUQC",
              uri: "spotify:track:4uLU6hMCjMI75M1A2tKUQC",
              name: "Clair de Lune",
              duration_ms: 302_000,
              is_local: false,
              artists: [{ name: "Claude Debussy" }, { name: "Ivan Ilić" }],
              album: {
                images: [
                  {
                    url: "https://i.scdn.co/image/640",
                    width: 640,
                    height: 640,
                  },
                  {
                    url: "https://i.scdn.co/image/300",
                    width: 300,
                    height: 300,
                  },
                  { url: "https://i.scdn.co/image/64", width: 64, height: 64 },
                ],
              },
            },
          },
        ]),
      ],
    });

    expect(await port.fetchLiked(1)).toEqual([
      {
        spotifyTrackId: "4uLU6hMCjMI75M1A2tKUQC",
        uri: "spotify:track:4uLU6hMCjMI75M1A2tKUQC",
        title: "Clair de Lune",
        artists: ["Claude Debussy", "Ivan Ilić"],
        imageUrl: "https://i.scdn.co/image/300",
        durationMs: 302_000,
      },
    ]);
  });

  it("leaves imageUrl absent for a track with no album art", async () => {
    const { port } = buildLivePort({ api: [likedPage(["t1"])] });

    const [track] = await port.fetchLiked(1);

    expect(track).not.toHaveProperty("imageUrl");
  });

  it("normalizes a blank Spotify track name to a non-empty title", async () => {
    const { port } = buildLivePort({
      api: [
        page([
          {
            track: wireTrack("blank", { name: "" }),
          },
          {
            track: wireTrack("named", { name: "Clair de Lune" }),
          },
        ]),
      ],
    });

    const tracks = await port.fetchLiked(10);
    expect(tracks.map((t) => t.title)).toEqual([
      "Untitled track",
      "Clair de Lune",
    ]);
  });

  it("drops tracks with a negative duration_ms instead of poisoning SyncStore", async () => {
    const { port } = buildLivePort({
      api: [
        page([
          { track: wireTrack("ok", { duration_ms: 120_000 }) },
          { track: wireTrack("neg", { duration_ms: -1 }) },
        ]),
      ],
    });

    const tracks = await port.fetchLiked(10);
    expect(tracks.map((t) => t.spotifyTrackId)).toEqual(["ok"]);
  });
});

describe("playback", () => {
  it("is unavailable when no playback is injected", async () => {
    const { port } = buildLivePort();

    expect(await port.isPlaybackAvailable()).toBe(false);
    expect(await failureOf(port.play("t1"))).toEqual({
      kind: "playback_unavailable",
    });
  });

  it("opens the track in the Spotify app through an injected deep link", async () => {
    const opened: string[] = [];
    const { port } = buildLivePort({
      playback: new DeepLinkPlayback({
        openUrl: async (url) => {
          opened.push(url);
        },
        tryAppFirst: true,
      }),
    });

    expect(await port.isPlaybackAvailable()).toBe(true);
    await port.play("t1");

    expect(opened).toEqual(["spotify:track:t1"]);
    expect(await failureOf(port.pause())).toEqual({
      kind: "playback_unavailable",
    });
  });

  it("falls back to the web player when the Spotify app is missing", async () => {
    const opened: string[] = [];
    const { port } = buildLivePort({
      playback: new DeepLinkPlayback({
        openUrl: async (url) => {
          opened.push(url);
          if (url.startsWith("spotify:")) {
            throw new Error("No app handles spotify:");
          }
        },
        tryAppFirst: true,
      }),
    });

    await port.play("t1");

    expect(opened).toEqual([
      "spotify:track:t1",
      "https://open.spotify.com/track/t1",
    ]);
  });
});
