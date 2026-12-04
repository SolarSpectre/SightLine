import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createSpotifyAuth, SPOTIFY_TOKEN_URL } from "./spotify-auth";
import { InMemoryTokenStore } from "./token-store";
import type { AuthBrowser, PkceCrypto } from "./pkce";

type TokenResponse = {
  status: number;
  headers: { get: () => null };
  json: () => Promise<unknown>;
};
type Gate = { resolve: (value: TokenResponse) => void };

function json(status: number, body: unknown): TokenResponse {
  return {
    status,
    headers: { get: () => null },
    json: async () => body,
  };
}

const pkceCrypto: PkceCrypto = {
  async randomBytes(n) {
    return new Uint8Array(randomBytes(n));
  },
  async sha256(input) {
    return new Uint8Array(createHash("sha256").update(input, "utf8").digest());
  },
};

function approvingBrowser(): AuthBrowser {
  return {
    async openAuthSession(authUrl, redirectUri) {
      const state = new URL(authUrl).searchParams.get("state");
      return {
        kind: "redirect",
        url: `${redirectUri}?code=b-code&state=${state}`,
      };
    },
  };
}

async function waitForGate(gates: Gate[]) {
  for (let i = 0; i < 50 && gates.length === 0; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  expect(gates).toHaveLength(1);
}

describe("refresh generation races", () => {
  it("does not resurrect tokens after Disconnect while a refresh is in flight", async () => {
    const nowMs = Date.parse("2026-12-04T12:00:00.000Z");
    const gates: Gate[] = [];
    const tokenStore = new InMemoryTokenStore({
      accessToken: "A-access-1",
      refreshToken: "A-refresh-1",
      expiresAtMs: nowMs - 1,
    });
    const auth = createSpotifyAuth({
      clientId: "cid",
      redirectUri: "sightline://spotify-auth",
      tokenStore,
      authBrowser: approvingBrowser(),
      pkceCrypto,
      fetch: async (url) => {
        if (url === SPOTIFY_TOKEN_URL) {
          return await new Promise<TokenResponse>((resolve) => {
            gates.push({ resolve });
          });
        }
        return json(200, {});
      },
      now: () => nowMs,
    });

    const browse = auth.accessToken();
    await waitForGate(gates);

    await auth.disconnect();
    expect(await auth.isAuthorized()).toBe(false);

    gates[0]!.resolve(
      json(200, {
        access_token: "A-access-2",
        refresh_token: "A-refresh-2",
        expires_in: 3600,
      }),
    );
    await expect(browse).rejects.toMatchObject({
      failure: { kind: "not_authorized" },
    });
    expect(await auth.isAuthorized()).toBe(false);
    expect(await tokenStore.load()).toBeNull();
  });

  it("does not let Account A's refresh overwrite Account B after re-auth", async () => {
    const nowMs = Date.parse("2026-12-04T12:00:00.000Z");
    const gates: Gate[] = [];
    const tokenStore = new InMemoryTokenStore({
      accessToken: "A-access-1",
      refreshToken: "A-refresh-1",
      expiresAtMs: nowMs - 1,
    });
    const auth = createSpotifyAuth({
      clientId: "cid",
      redirectUri: "sightline://spotify-auth",
      tokenStore,
      authBrowser: approvingBrowser(),
      pkceCrypto,
      fetch: async (url, init) => {
        if (url === SPOTIFY_TOKEN_URL) {
          const body = init?.body ?? "";
          if (body.includes("authorization_code")) {
            return json(200, {
              access_token: "B-access",
              refresh_token: "B-refresh",
              expires_in: 3600,
            });
          }
          return await new Promise<TokenResponse>((resolve) => {
            gates.push({ resolve });
          });
        }
        return json(200, {});
      },
      now: () => nowMs,
    });

    const staleRefresh = auth.accessToken();
    await waitForGate(gates);

    await auth.connect();
    expect((await tokenStore.load())?.accessToken).toBe("B-access");

    gates[0]!.resolve(
      json(200, {
        access_token: "A-access-2",
        refresh_token: "A-refresh-2",
        expires_in: 3600,
      }),
    );
    await expect(staleRefresh).rejects.toMatchObject({
      failure: { kind: "not_authorized" },
    });
    expect((await tokenStore.load())?.accessToken).toBe("B-access");
    expect(await auth.isAuthorized()).toBe(true);
  });

  it("does not wipe Account B when Account A's stale refresh gets invalid_grant", async () => {
    const nowMs = Date.parse("2026-12-04T12:00:00.000Z");
    const gates: Gate[] = [];
    const tokenStore = new InMemoryTokenStore({
      accessToken: "A-access-1",
      refreshToken: "A-refresh-1",
      expiresAtMs: nowMs - 1,
    });
    const auth = createSpotifyAuth({
      clientId: "cid",
      redirectUri: "sightline://spotify-auth",
      tokenStore,
      authBrowser: approvingBrowser(),
      pkceCrypto,
      fetch: async (url, init) => {
        if (url === SPOTIFY_TOKEN_URL) {
          const body = init?.body ?? "";
          if (body.includes("authorization_code")) {
            return json(200, {
              access_token: "B-access",
              refresh_token: "B-refresh",
              expires_in: 3600,
            });
          }
          return await new Promise<TokenResponse>((resolve) => {
            gates.push({ resolve });
          });
        }
        return json(200, {});
      },
      now: () => nowMs,
    });

    const staleRefresh = auth.accessToken();
    await waitForGate(gates);
    await auth.connect();
    expect((await tokenStore.load())?.accessToken).toBe("B-access");

    gates[0]!.resolve(json(400, { error: "invalid_grant" }));
    await expect(staleRefresh).rejects.toMatchObject({
      failure: { kind: "not_authorized" },
    });
    expect(await auth.isAuthorized()).toBe(true);
    expect((await tokenStore.load())?.accessToken).toBe("B-access");
  });

  it("skips a second refresh when the rejected access token is already stale", async () => {
    const nowMs = Date.parse("2026-12-04T12:00:00.000Z");
    let tokenPosts = 0;
    const tokenStore = new InMemoryTokenStore({
      accessToken: "access-1",
      refreshToken: "refresh-1",
      expiresAtMs: nowMs + 3_600_000,
    });
    const auth = createSpotifyAuth({
      clientId: "cid",
      redirectUri: "sightline://spotify-auth",
      tokenStore,
      authBrowser: approvingBrowser(),
      pkceCrypto,
      fetch: async (url) => {
        if (url === SPOTIFY_TOKEN_URL) {
          tokenPosts += 1;
          return json(200, {
            access_token: `access-${tokenPosts + 1}`,
            refresh_token: "refresh-1",
            expires_in: 3600,
          });
        }
        return json(200, {});
      },
      now: () => nowMs,
    });

    const first = await auth.refreshAfterRejection("access-1");
    expect(first).toBe("access-2");
    expect(tokenPosts).toBe(1);

    const second = await auth.refreshAfterRejection("access-1");
    expect(second).toBe("access-2");
    expect(tokenPosts).toBe(1);
  });
});
