import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createWebApiSpotifyPort } from "./web-api-spotify-port";
import { InMemoryTokenStore } from "./token-store";
import type { AuthBrowser, PkceCrypto } from "./pkce";
import { SPOTIFY_TOKEN_URL } from "./spotify-auth";

type Resp = {
  status: number;
  headers: { get: (n: string) => string | null };
  json: () => Promise<unknown>;
};
type Gate = { resolve: (r: Resp) => void; url: string; auth?: string };

function json(status: number, body: unknown): Resp {
  return {
    status,
    headers: { get: () => null },
    json: async () => body,
  };
}

const pkceCrypto: PkceCrypto = {
  randomBytes: async (n) => new Uint8Array(randomBytes(n)),
  sha256: async (s) =>
    new Uint8Array(createHash("sha256").update(s, "utf8").digest()),
};

function approvingBrowser(code = "b-code"): AuthBrowser {
  return {
    async openAuthSession(authUrl, redirectUri) {
      const state = new URL(authUrl).searchParams.get("state");
      return {
        kind: "redirect",
        url: `${redirectUri}?code=${code}&state=${state}`,
      };
    },
  };
}

async function waitForCount(arr: unknown[], n: number) {
  for (let i = 0; i < 100 && arr.length < n; i += 1) {
    await new Promise((r) => setTimeout(r, 0));
  }
  expect(arr.length).toBeGreaterThanOrEqual(n);
}

const nowMs = Date.parse("2026-12-04T12:00:00.000Z");

describe("HTTP account-switch races", () => {
  it("does not wipe Account B when a stale post-refresh 401 lands", async () => {
    const apiGates: Gate[] = [];
    const tokenStore = new InMemoryTokenStore({
      accessToken: "A-access-1",
      refreshToken: "A-refresh-1",
      expiresAtMs: nowMs + 3_600_000,
    });
    const port = createWebApiSpotifyPort({
      clientId: "cid",
      redirectUri: "sightline://spotify-auth",
      tokenStore,
      authBrowser: approvingBrowser("b-auth-code"),
      pkceCrypto,
      sleep: async () => {},
      now: () => nowMs,
      fetch: async (url, init) => {
        if (url === SPOTIFY_TOKEN_URL) {
          if (String(init?.body ?? "").includes("authorization_code")) {
            return json(200, {
              access_token: "B-access-1",
              refresh_token: "B-refresh-1",
              expires_in: 3600,
            });
          }
          return json(200, {
            access_token: "A-access-2",
            refresh_token: "A-refresh-2",
            expires_in: 3600,
          });
        }
        const authHeader = init?.headers?.Authorization ?? "";
        if (authHeader === "Bearer A-access-1") {
          return json(401, {});
        }
        if (authHeader === "Bearer A-access-2") {
          return await new Promise<Resp>((resolve) => {
            apiGates.push({ resolve, url, auth: authHeader });
          });
        }
        return json(200, { items: [], next: null });
      },
    });

    const staleCall = port.fetchLiked(10);
    await waitForCount(apiGates, 1);

    await port.disconnect();
    await port.authorize();
    expect(await port.isAuthorized()).toBe(true);
    expect((await tokenStore.load())?.accessToken).toBe("B-access-1");

    apiGates[0]!.resolve(json(401, {}));
    await expect(staleCall).rejects.toMatchObject({
      failure: { kind: "not_authorized" },
    });

    expect(await port.isAuthorized()).toBe(true);
    expect((await tokenStore.load())?.accessToken).toBe("B-access-1");
  });

  it("does not replay Account A's URL with Account B's bearer after a stale 401", async () => {
    const apiGates: Gate[] = [];
    const seenRequests: { url: string; auth: string }[] = [];
    const tokenStore = new InMemoryTokenStore({
      accessToken: "A-access-1",
      refreshToken: "A-refresh-1",
      expiresAtMs: nowMs + 3_600_000,
    });
    const port = createWebApiSpotifyPort({
      clientId: "cid",
      redirectUri: "sightline://spotify-auth",
      tokenStore,
      authBrowser: approvingBrowser("b-auth-code"),
      pkceCrypto,
      sleep: async () => {},
      now: () => nowMs,
      fetch: async (url, init) => {
        if (url === SPOTIFY_TOKEN_URL) {
          return json(200, {
            access_token: "B-access-1",
            refresh_token: "B-refresh-1",
            expires_in: 3600,
          });
        }
        const authHeader = init?.headers?.Authorization ?? "";
        seenRequests.push({ url, auth: authHeader });
        if (authHeader === "Bearer A-access-1") {
          return await new Promise<Resp>((resolve) => {
            apiGates.push({ resolve, url, auth: authHeader });
          });
        }
        return json(200, {
          items: [
            {
              track: {
                type: "track",
                id: "b-track-1",
                uri: "spotify:track:b-track-1",
                name: "B Secret Track",
                duration_ms: 120_000,
                artists: [{ name: "B Artist" }],
                album: { images: [] },
              },
            },
          ],
          next: null,
        });
      },
    });

    const staleCall = port.fetchPlaylistTracks("account-A-private-playlist");
    await waitForCount(apiGates, 1);

    await port.disconnect();
    await port.authorize();

    apiGates[0]!.resolve(json(401, {}));
    await expect(staleCall).rejects.toMatchObject({
      failure: { kind: "not_authorized" },
    });

    expect(
      seenRequests.some(
        (r) =>
          r.url.includes("account-A-private-playlist") &&
          r.auth === "Bearer B-access-1",
      ),
    ).toBe(false);
    expect((await tokenStore.load())?.accessToken).toBe("B-access-1");
  });
});
