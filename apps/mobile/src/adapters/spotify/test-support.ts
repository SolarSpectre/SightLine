import {
  isSpotifyError,
  type SpotifyFailure,
  type SpotifyTrackMeta,
} from "../../domain";
import type { FakeSpotifyLibrary } from "../fake-spotify-port";
import type { AuthBrowser, PkceCrypto } from "./pkce";
import type { SpotifyPlayback } from "./deep-link-playback";
import { SPOTIFY_API_BASE, type FetchLike } from "./spotify-http";
import { SPOTIFY_TOKEN_URL } from "./spotify-auth";
import { InMemoryTokenStore, type SpotifyTokens } from "./token-store";
import { createWebApiSpotifyPort } from "./web-api-spotify-port";

export type Reply =
  | { status: number; json?: unknown; headers?: Record<string, string> }
  | { networkError: true };

export type RecordedRequest = {
  url: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
};

type Responder = Reply[] | ((request: RecordedRequest) => Reply);

/** Answers token-endpoint and API requests from separate scripts and records every request. */
export function scriptedFetch(script: { token?: Responder; api?: Responder }) {
  const requests: RecordedRequest[] = [];
  const fetch: FetchLike = async (url, init) => {
    const request: RecordedRequest = {
      url,
      method: init?.method ?? "GET",
      headers: init?.headers ?? {},
      body: init?.body,
    };
    requests.push(request);
    const reply = answer(
      url === SPOTIFY_TOKEN_URL ? script.token : script.api,
      request,
    );
    if ("networkError" in reply) {
      throw new TypeError("Network request failed");
    }
    return {
      status: reply.status,
      headers: {
        get: (name: string) => {
          const match = Object.entries(reply.headers ?? {}).find(
            ([key]) => key.toLowerCase() === name.toLowerCase(),
          );
          return match ? match[1] : null;
        },
      },
      json: async () => {
        if (reply.json === undefined) {
          throw new SyntaxError("Unexpected end of JSON input");
        }
        return reply.json;
      },
    };
  };
  return {
    fetch,
    requests,
    apiRequests: () => requests.filter((r) => r.url !== SPOTIFY_TOKEN_URL),
    tokenRequests: () => requests.filter((r) => r.url === SPOTIFY_TOKEN_URL),
  };
}

function answer(
  responder: Responder | undefined,
  request: RecordedRequest,
): Reply {
  if (typeof responder === "function") {
    return responder(request);
  }
  const next = responder?.shift();
  if (!next) {
    throw new Error(`Unscripted request: ${request.method} ${request.url}`);
  }
  return next;
}

export const CLOCK_START_MS = Date.parse("2026-12-04T12:00:00.000Z");

/** `sleep` advances `now` and records the wait, so backoff runs instantly and exactly. */
export function fakeClock(startMs = CLOCK_START_MS) {
  let nowMs = startMs;
  const waits: number[] = [];
  return {
    now: () => nowMs,
    sleep: async (ms: number) => {
      waits.push(ms);
      nowMs += ms;
    },
    waits,
  };
}

export async function failureOf(
  promise: Promise<unknown>,
): Promise<SpotifyFailure> {
  return (await spotifyErrorOf(promise)).failure;
}

export async function spotifyErrorOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => {
      throw new Error("Expected a rejection");
    },
    (e: unknown) => e,
  );
  if (!isSpotifyError(error)) {
    throw error;
  }
  return error;
}

/** RFC 7636 appendix B octets; the verifier they encode is `RFC7636_VERIFIER`. */
const RFC7636_OCTETS = [
  116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186,
  22, 212, 37, 77, 105, 214, 191, 240, 91, 88, 5, 88, 83, 132, 141, 121,
];
export const RFC7636_VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
export const RFC7636_CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

/** Real SHA-256 from Web Crypto. Random bytes are the RFC octets first, then a fixed state. */
export const rfc7636Crypto: PkceCrypto = {
  randomBytes: async (length) =>
    length === RFC7636_OCTETS.length
      ? Uint8Array.from(RFC7636_OCTETS)
      : Uint8Array.from({ length }, (_, i) => i),
  sha256: async (input) =>
    new Uint8Array(
      await globalThis.crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(input),
      ),
    ),
};

export const REDIRECT_URI = "sightline://spotify-auth";

/** Consent outcomes a learner can produce. `approve` echoes the issued state, as Spotify does. */
export function stubBrowser(
  outcome: "approve" | "cancel" | "deny" | "wrong_state" = "approve",
) {
  const authUrls: string[] = [];
  const browser: AuthBrowser = {
    async openAuthSession(authUrl, redirectUri) {
      authUrls.push(authUrl);
      const state = queryParam(authUrl, "state");
      switch (outcome) {
        case "approve":
          return {
            kind: "redirect",
            url: `${redirectUri}?code=auth-code-1&state=${state}`,
          };
        case "cancel":
          return { kind: "cancelled" };
        case "deny":
          return {
            kind: "redirect",
            url: `${redirectUri}?error=access_denied&state=${state}`,
          };
        case "wrong_state":
          return {
            kind: "redirect",
            url: `${redirectUri}?code=auth-code-1&state=forged`,
          };
      }
    },
  };
  return { browser, authUrls };
}

export function queryParam(url: string, name: string): string | null {
  const query = url.split("?")[1] ?? "";
  for (const pair of query.split("&")) {
    const [key, value = ""] = pair.split("=");
    if (key === name) {
      return decodeURIComponent(value.replace(/\+/g, " "));
    }
  }
  return null;
}

export function formBody(request: RecordedRequest): Record<string, string> {
  return Object.fromEntries(
    (request.body ?? "").split("&").map((pair) => {
      const [key = "", value = ""] = pair.split("=");
      return [decodeURIComponent(key), decodeURIComponent(value)];
    }),
  );
}

export function tokenGrant(overrides: Record<string, unknown> = {}): Reply {
  return {
    status: 200,
    json: {
      access_token: "access-new",
      token_type: "Bearer",
      expires_in: 3600,
      refresh_token: "refresh-new",
      ...overrides,
    },
  };
}

export function freshTokens(clock: { now: () => number }): SpotifyTokens {
  return {
    accessToken: "access-1",
    refreshToken: "refresh-1",
    expiresAtMs: clock.now() + 3_600_000,
  };
}

export function wireTrack(id: string, overrides: Record<string, unknown> = {}) {
  return {
    type: "track",
    id,
    uri: `spotify:track:${id}`,
    name: `Song ${id}`,
    duration_ms: 200_000,
    artists: [{ name: "Artist" }],
    album: { images: [] },
    is_local: false,
    ...overrides,
  };
}

export function page(items: unknown[], next: string | null = null): Reply {
  return { status: 200, json: { items, next, total: items.length } };
}

export function buildLivePort(
  options: {
    tokens?: SpotifyTokens | null;
    token?: Responder;
    api?: Responder;
    browser?: AuthBrowser;
    playback?: SpotifyPlayback;
  } = {},
) {
  const clock = fakeClock();
  const server = scriptedFetch({ token: options.token, api: options.api });
  const tokenStore = new InMemoryTokenStore(
    options.tokens === undefined ? freshTokens(clock) : options.tokens,
  );
  const port = createWebApiSpotifyPort({
    clientId: "client-123",
    redirectUri: REDIRECT_URI,
    tokenStore,
    authBrowser: options.browser ?? stubBrowser().browser,
    pkceCrypto: rfc7636Crypto,
    fetch: server.fetch,
    now: clock.now,
    sleep: clock.sleep,
    playback: options.playback,
  });
  return { port, server, clock, tokenStore };
}

/** Serves a FakeSpotifyLibrary as Spotify Web API JSON, one page per list, owned by user `me`. */
export function libraryApi(library: FakeSpotifyLibrary) {
  return (request: RecordedRequest): Reply => {
    const path = request.url.slice(SPOTIFY_API_BASE.length).split("?")[0];
    if (path === "/me") {
      return { status: 200, json: { id: "me" } };
    }
    if (path === "/me/tracks") {
      const limit = Number(queryParam(request.url, "limit"));
      return page(
        library.liked.slice(0, limit).map((t) => ({ track: toWire(t) })),
      );
    }
    if (path === "/me/playlists") {
      return page(
        library.playlists.map(({ playlist }) => ({
          id: playlist.playlistId,
          name: playlist.name,
          owner: { id: "me" },
          collaborative: false,
          items: { total: playlist.trackCount },
        })),
      );
    }
    const match = /^\/playlists\/([^/]+)\/items$/.exec(path ?? "");
    const entry = library.playlists.find(
      ({ playlist }) =>
        playlist.playlistId === decodeURIComponent(match?.[1] ?? ""),
    );
    if (entry) {
      return page(
        entry.tracks.map((t) => ({ item: toWire(t), is_local: false })),
      );
    }
    return {
      status: 404,
      json: { error: { status: 404, message: "Not found" } },
    };
  };
}

function toWire(track: SpotifyTrackMeta) {
  return wireTrack(track.spotifyTrackId, {
    uri: track.uri,
    name: track.title,
    duration_ms: track.durationMs,
    artists: track.artists.map((name) => ({ name })),
  });
}
