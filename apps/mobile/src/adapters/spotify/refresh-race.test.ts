import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createSpotifyAuth, SPOTIFY_TOKEN_URL } from "./spotify-auth";
import {
  InMemoryTokenStore,
  type SpotifyTokens,
  type TokenStore,
} from "./token-store";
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

async function tick(n = 5) {
  for (let i = 0; i < n; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

async function waitForGate(gates: Gate[]) {
  for (let i = 0; i < 50 && gates.length === 0; i += 1) {
    await tick(1);
  }
  expect(gates).toHaveLength(1);
}

describe("refresh generation races", () => {
  it("clears tokens after a completed refresh when Disconnect runs next", async () => {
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
    gates[0]!.resolve(
      json(200, {
        access_token: "A-access-2",
        refresh_token: "A-refresh-2",
        expires_in: 3600,
      }),
    );
    await expect(browse).resolves.toBe("A-access-2");
    await auth.disconnect();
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

    // Exclusive mutex: A's refresh finishes before connect starts.
    const staleRefresh = auth.accessToken();
    await waitForGate(gates);
    gates[0]!.resolve(
      json(200, {
        access_token: "A-access-2",
        refresh_token: "A-refresh-2",
        expires_in: 3600,
      }),
    );
    await staleRefresh;
    await auth.connect();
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
    gates[0]!.resolve(json(400, { error: "invalid_grant" }));
    await expect(staleRefresh).rejects.toMatchObject({
      failure: { kind: "not_authorized" },
    });
    // A was cleared; connect B.
    await auth.connect();
    expect((await tokenStore.load())?.accessToken).toBe("B-access");
    expect(await auth.isAuthorized()).toBe(true);
  });

  it("skips a second refresh when the rejected access token is already stale", async () => {
    const nowMs = Date.parse("2026-12-04T12:00:00.000Z");
    let refreshPosts = 0;
    const tokenStore = new InMemoryTokenStore({
      accessToken: "A-access-2",
      refreshToken: "A-refresh-2",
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
          refreshPosts += 1;
          return json(200, {
            access_token: "A-access-3",
            refresh_token: "A-refresh-3",
            expires_in: 3600,
          });
        }
        return json(200, {});
      },
      now: () => nowMs,
    });

    await expect(auth.refreshAfterRejection("A-access-1")).resolves.toBe(
      "A-access-2",
    );
    expect(refreshPosts).toBe(0);
  });

  it("keeps Account A when Connect is cancelled after a refresh completes", async () => {
    const nowMs = Date.parse("2026-12-04T12:00:00.000Z");
    const gates: Gate[] = [];
    let consentResolve!: (value: { kind: "cancelled" }) => void;
    const consentOpen = new Promise<{ kind: "cancelled" }>((resolve) => {
      consentResolve = resolve;
    });
    const tokenStore = new InMemoryTokenStore({
      accessToken: "A-access-1",
      refreshToken: "A-refresh-1",
      expiresAtMs: nowMs - 1,
    });
    const auth = createSpotifyAuth({
      clientId: "cid",
      redirectUri: "sightline://spotify-auth",
      tokenStore,
      authBrowser: {
        async openAuthSession() {
          return await consentOpen;
        },
      },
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

    const refresh = auth.accessToken();
    await waitForGate(gates);
    gates[0]!.resolve(
      json(200, {
        access_token: "A-access-2",
        refresh_token: "A-refresh-2",
        expires_in: 3600,
      }),
    );
    await expect(refresh).resolves.toBe("A-access-2");

    const connectP = auth.connect();
    await tick(10);
    consentResolve({ kind: "cancelled" });
    await expect(connectP).rejects.toMatchObject({
      failure: { kind: "auth_cancelled" },
    });
    expect((await tokenStore.load())?.accessToken).toBe("A-access-2");
    expect(await auth.isAuthorized()).toBe(true);
  });

  it("dedupes refresh POSTs by refresh-token value", async () => {
    const nowMs = Date.parse("2026-12-04T12:00:00.000Z");
    const gates: Gate[] = [];
    const posts: string[] = [];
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
          const body = new URLSearchParams(init?.body ?? "");
          posts.push(body.get("refresh_token") ?? "code");
          return await new Promise<TokenResponse>((resolve) => {
            gates.push({ resolve });
          });
        }
        return json(200, {});
      },
      now: () => nowMs,
    });

    // Serialized callers: first refresh completes; second sees fresh tokens.
    const a = auth.accessToken();
    await waitForGate(gates);
    gates[0]!.resolve(
      json(200, {
        access_token: "A-access-2",
        refresh_token: "A-refresh-2",
        expires_in: 3600,
      }),
    );
    await expect(a).resolves.toBe("A-access-2");
    await expect(auth.accessToken()).resolves.toBe("A-access-2");
    expect(posts.filter((p) => p === "A-refresh-1")).toHaveLength(1);
  });

  it("starts a new refresh after Disconnect instead of reusing a stale grant", async () => {
    const nowMs = Date.parse("2026-12-04T12:00:00.000Z");
    const posts: string[] = [];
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
          const body = new URLSearchParams(init?.body ?? "");
          const rt = body.get("refresh_token") ?? "code";
          posts.push(rt);
          if (rt === "A-refresh-1") {
            return json(200, {
              access_token: "A-access-2",
              refresh_token: "A-refresh-2",
              expires_in: 3600,
            });
          }
          if (rt === "B-refresh") {
            return json(200, {
              access_token: "B-access-2",
              refresh_token: "B-refresh-2",
              expires_in: 3600,
            });
          }
          return json(200, {
            access_token: "B-access",
            refresh_token: "B-refresh",
            expires_in: 3600,
          });
        }
        return json(200, {});
      },
      now: () => nowMs,
    });

    await auth.accessToken();
    await auth.disconnect();
    await auth.connect();
    await tokenStore.save({
      accessToken: "B-access",
      refreshToken: "B-refresh",
      expiresAtMs: nowMs - 1,
    });
    await expect(auth.accessToken()).resolves.toBe("B-access-2");
    expect(posts).toContain("B-refresh");
    expect(posts.filter((p) => p === "A-refresh-1")).toHaveLength(1);
  });

  it("does not sign Account B out when only B's refresh token is posted", async () => {
    const nowMs = Date.parse("2026-12-04T12:00:00.000Z");
    const live = new Set(["B-refresh"]);
    const posts: string[] = [];
    const tokenStore = new InMemoryTokenStore({
      accessToken: "B-access",
      refreshToken: "B-refresh",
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
          const body = new URLSearchParams(init?.body ?? "");
          const rt = body.get("refresh_token")!;
          posts.push(rt);
          if (!live.has(rt)) {
            return json(400, { error: "invalid_grant" });
          }
          live.delete(rt);
          live.add("B-refresh-2");
          return json(200, {
            access_token: "B-access-2",
            refresh_token: "B-refresh-2",
            expires_in: 3600,
          });
        }
        return json(200, {});
      },
      now: () => nowMs,
    });

    const a = auth.accessToken();
    const b = auth.refreshAfterRejection("B-access");
    await expect(a).resolves.toBe("B-access-2");
    await expect(b).resolves.toBe("B-access-2");
    expect(posts.filter((p) => p === "B-refresh")).toHaveLength(1);
    expect(await auth.isAuthorized()).toBe(true);
  });

  it("does not resurrect tokens when async save settles after Disconnect", async () => {
    const nowMs = Date.parse("2026-12-04T12:00:00.000Z");
    let stored: SpotifyTokens | null = {
      accessToken: "A-access-1",
      refreshToken: "A-refresh-1",
      expiresAtMs: nowMs - 1,
    };
    let releaseSave: (() => void) | undefined;
    let saveStarted!: Promise<void>;
    const asyncTokenStore: TokenStore = {
      async load() {
        return stored ? { ...stored } : null;
      },
      async save(tokens) {
        saveStarted = new Promise<void>((r) => {
          releaseSave = r;
        });
        await saveStarted;
        stored = { ...tokens };
      },
      async clear() {
        stored = null;
      },
    };
    const auth = createSpotifyAuth({
      clientId: "cid",
      redirectUri: "sightline://spotify-auth",
      tokenStore: asyncTokenStore,
      authBrowser: approvingBrowser(),
      pkceCrypto,
      fetch: async (url) => {
        if (url === SPOTIFY_TOKEN_URL) {
          return json(200, {
            access_token: "A-access-2",
            refresh_token: "A-refresh-2",
            expires_in: 3600,
          });
        }
        return json(200, {});
      },
      now: () => nowMs,
    });

    const refreshPromise = auth.accessToken();
    await tick(20);
    // Save is gated; disconnect is queued behind the exclusive refresh.
    expect(releaseSave).toBeTypeOf("function");
    const disconnectP = auth.disconnect();
    releaseSave!();
    await refreshPromise;
    await disconnectP;
    expect(await auth.isAuthorized()).toBe(false);
    expect(await asyncTokenStore.load()).toBeNull();
  });
});
