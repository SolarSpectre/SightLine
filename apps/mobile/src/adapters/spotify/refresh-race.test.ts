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

  it("does not let a refresh started during open consent overwrite Account B", async () => {
    const nowMs = Date.parse("2026-12-04T12:00:00.000Z");
    const refreshGates: Gate[] = [];
    let consentResolve!: (value: { kind: "redirect"; url: string }) => void;
    const consentOpen = new Promise<{ kind: "redirect"; url: string }>(
      (resolve) => {
        consentResolve = resolve;
      },
    );
    let sawAuthUrl = "";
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
        async openAuthSession(authUrl, redirectUri) {
          sawAuthUrl = authUrl;
          await consentOpen;
          const state = new URL(authUrl).searchParams.get("state");
          return {
            kind: "redirect",
            url: `${redirectUri}?code=b-code&state=${state}`,
          };
        },
      },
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
            refreshGates.push({ resolve });
          });
        }
        return json(200, {});
      },
      now: () => nowMs,
    });

    // Refresh starts before consent so the POST is in flight; mid-consent
    // callers wait on the consent barrier instead of posting with A.
    const staleRefresh = auth.accessToken();
    await waitForGate(refreshGates);

    const connectB = auth.connect();
    for (let i = 0; i < 80 && !sawAuthUrl; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(sawAuthUrl).not.toBe("");

    consentResolve({ kind: "redirect", url: "unused" });
    await connectB;
    expect((await tokenStore.load())?.accessToken).toBe("B-access");

    refreshGates[0]!.resolve(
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
  });

  it("does not wipe Account B when invalid_grant settles during open consent", async () => {
    const nowMs = Date.parse("2026-12-04T12:00:00.000Z");
    const refreshGates: Gate[] = [];
    let consentResolve!: (value: unknown) => void;
    const consentOpen = new Promise((resolve) => {
      consentResolve = resolve;
    });
    let sawAuthUrl = "";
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
        async openAuthSession(authUrl, redirectUri) {
          sawAuthUrl = authUrl;
          await consentOpen;
          const state = new URL(authUrl).searchParams.get("state");
          return {
            kind: "redirect",
            url: `${redirectUri}?code=b-code&state=${state}`,
          };
        },
      },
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
            refreshGates.push({ resolve });
          });
        }
        return json(200, {});
      },
      now: () => nowMs,
    });

    const staleRefresh = auth.accessToken();
    await waitForGate(refreshGates);
    const connectB = auth.connect();
    for (let i = 0; i < 80 && !sawAuthUrl; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    consentResolve(null);
    await connectB;
    expect((await tokenStore.load())?.accessToken).toBe("B-access");

    refreshGates[0]!.resolve(json(400, { error: "invalid_grant" }));
    await expect(staleRefresh).rejects.toMatchObject({
      failure: { kind: "not_authorized" },
    });
    expect(await auth.isAuthorized()).toBe(true);
    expect((await tokenStore.load())?.accessToken).toBe("B-access");
  });

  it("keeps Account A when Connect is cancelled while a refresh is in flight", async () => {
    const nowMs = Date.parse("2026-12-04T12:00:00.000Z");
    const refreshGates: Gate[] = [];
    let consentResolve!: (value: { kind: "cancelled" }) => void;
    const consentOpen = new Promise<{ kind: "cancelled" }>((resolve) => {
      consentResolve = resolve;
    });
    let sawAuth = false;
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
          sawAuth = true;
          return await consentOpen;
        },
      },
      pkceCrypto,
      fetch: async (url) => {
        if (url === SPOTIFY_TOKEN_URL) {
          return await new Promise<TokenResponse>((resolve) => {
            refreshGates.push({ resolve });
          });
        }
        return json(200, {});
      },
      now: () => nowMs,
    });

    const refresh = auth.accessToken();
    await waitForGate(refreshGates);

    const connectP = auth.connect();
    for (let i = 0; i < 80 && !sawAuth; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    consentResolve({ kind: "cancelled" });
    await expect(connectP).rejects.toMatchObject({
      failure: { kind: "auth_cancelled" },
    });

    refreshGates[0]!.resolve(
      json(200, {
        access_token: "A-access-2",
        refresh_token: "A-refresh-2",
        expires_in: 3600,
      }),
    );
    // Cancel keeps the prior account: the rotated grant may land (N1).
    await expect(refresh).resolves.toBe("A-access-2");
    expect((await tokenStore.load())?.accessToken).toBe("A-access-2");
    expect(await auth.isAuthorized()).toBe(true);
  });

  it("keeps Account B's single-flight gate when a stale refresh finally runs", async () => {
    const nowMs = Date.parse("2026-12-04T12:00:00.000Z");
    type NamedGate = Gate & { refreshToken: string };
    const gates: NamedGate[] = [];
    const refreshPosts: string[] = [];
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
          const body = String(init?.body ?? "");
          if (body.includes("authorization_code")) {
            return json(200, {
              access_token: "B-access",
              refresh_token: "B-refresh",
              expires_in: 30,
            });
          }
          const refreshToken =
            new URLSearchParams(body).get("refresh_token") ?? "";
          refreshPosts.push(refreshToken);
          return await new Promise<TokenResponse>((resolve) => {
            gates.push({ refreshToken, resolve });
          });
        }
        return json(200, {});
      },
      now: () => nowMs,
    });

    const staleA = auth.accessToken().then(
      (token) => ({ ok: true as const, token }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    for (let i = 0; i < 80 && gates.length < 1; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(gates).toHaveLength(1);

    await auth.disconnect();
    await auth.connect();

    const b1 = auth.accessToken();
    for (let i = 0; i < 80 && gates.length < 2; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(gates).toHaveLength(2);

    gates[0]!.resolve(
      json(200, {
        access_token: "A-access-2",
        refresh_token: "A-refresh-2",
        expires_in: 3600,
      }),
    );
    await staleA;
    await new Promise((resolve) => setTimeout(resolve, 0));

    const b2 = auth.accessToken();
    await new Promise((resolve) => setTimeout(resolve, 10));

    const bRefreshGates = gates.filter((g) => g.refreshToken === "B-refresh");
    expect(bRefreshGates).toHaveLength(1);
    expect(refreshPosts.filter((rt) => rt === "B-refresh")).toHaveLength(1);

    gates[1]!.resolve(
      json(200, {
        access_token: "B-access-2",
        refresh_token: "B-refresh",
        expires_in: 3600,
      }),
    );
    await expect(b1).resolves.toBe("B-access-2");
    await expect(b2).resolves.toBe("B-access-2");
    expect((await tokenStore.load())?.accessToken).toBe("B-access-2");
  });

  it("starts a new refresh after Disconnect instead of reusing a stale gate", async () => {
    const nowMs = Date.parse("2026-12-04T12:00:00.000Z");
    const gates: Gate[] = [];
    const refreshPosts: string[] = [];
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
          const body = String(init?.body ?? "");
          if (body.includes("authorization_code")) {
            return json(200, {
              access_token: "B-access",
              refresh_token: "B-refresh",
              expires_in: 30,
            });
          }
          const refreshToken =
            new URLSearchParams(body).get("refresh_token") ?? "";
          refreshPosts.push(refreshToken);
          return await new Promise<TokenResponse>((resolve) => {
            gates.push({ resolve });
          });
        }
        return json(200, {});
      },
      now: () => nowMs,
    });

    const staleA = auth.accessToken();
    await waitForGate(gates);
    await auth.disconnect();
    await auth.connect();

    const bToken = auth.accessToken();
    for (let i = 0; i < 80 && gates.length < 2; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(gates).toHaveLength(2);
    expect(refreshPosts).toEqual(["A-refresh-1", "B-refresh"]);

    gates[1]!.resolve(
      json(200, {
        access_token: "B-access-2",
        refresh_token: "B-refresh",
        expires_in: 3600,
      }),
    );
    await expect(bToken).resolves.toBe("B-access-2");

    gates[0]!.resolve(
      json(200, {
        access_token: "A-access-2",
        refresh_token: "A-refresh-2",
        expires_in: 3600,
      }),
    );
    await expect(staleA).rejects.toMatchObject({
      failure: { kind: "not_authorized" },
    });
    expect((await tokenStore.load())?.accessToken).toBe("B-access-2");
  });

  it("does not sign Account B out when a duplicate refresh would get invalid_grant", async () => {
    const nowMs = Date.parse("2026-12-04T12:00:00.000Z");
    type NamedGate = Gate & { refreshToken: string };
    const gates: NamedGate[] = [];
    let bRefreshCount = 0;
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
          const body = String(init?.body ?? "");
          if (body.includes("authorization_code")) {
            return json(200, {
              access_token: "B-access",
              refresh_token: "B-refresh",
              expires_in: 30,
            });
          }
          const refreshToken =
            new URLSearchParams(body).get("refresh_token") ?? "";
          if (refreshToken === "B-refresh") {
            bRefreshCount += 1;
          }
          return await new Promise<TokenResponse>((resolve) => {
            gates.push({ refreshToken, resolve });
          });
        }
        return json(200, {});
      },
      now: () => nowMs,
    });

    const staleA = auth.accessToken().then(
      () => null,
      () => null,
    );
    for (let i = 0; i < 80 && gates.length < 1; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    await auth.disconnect();
    await auth.connect();

    const b1 = auth.accessToken();
    for (let i = 0; i < 80 && gates.length < 2; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    gates[0]!.resolve(
      json(200, {
        access_token: "A-access-2",
        refresh_token: "A-refresh-2",
        expires_in: 3600,
      }),
    );
    await staleA;
    await new Promise((resolve) => setTimeout(resolve, 0));

    const b2 = auth.accessToken();
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(bRefreshCount).toBe(1);

    // First B refresh rotates; a hypothetical second POST would be invalid_grant.
    gates[1]!.resolve(
      json(200, {
        access_token: "B-access-2",
        refresh_token: "B-refresh-2",
        expires_in: 3600,
      }),
    );
    await expect(b1).resolves.toBe("B-access-2");
    await expect(b2).resolves.toBe("B-access-2");
    expect(await auth.isAuthorized()).toBe(true);
    expect((await tokenStore.load())?.accessToken).toBe("B-access-2");
  });

  it("clears a stale inFlightRefresh when connect starts without disconnect", async () => {
    let clock = Date.parse("2026-12-04T12:00:00.000Z");
    const gates: Gate[] = [];
    const refreshPosts: string[] = [];
    const tokenStore = new InMemoryTokenStore({
      accessToken: "A-access-1",
      refreshToken: "A-refresh-1",
      expiresAtMs: clock - 1,
    });
    const auth = createSpotifyAuth({
      clientId: "cid",
      redirectUri: "sightline://spotify-auth",
      tokenStore,
      authBrowser: approvingBrowser(),
      pkceCrypto,
      fetch: async (url, init) => {
        if (url === SPOTIFY_TOKEN_URL) {
          const body = String(init?.body ?? "");
          if (body.includes("authorization_code")) {
            return json(200, {
              access_token: "B-access-1",
              refresh_token: "B-refresh-1",
              expires_in: 120,
            });
          }
          const refreshToken =
            new URLSearchParams(body).get("refresh_token") ?? "";
          refreshPosts.push(refreshToken);
          return await new Promise<TokenResponse>((resolve) => {
            gates.push({ resolve });
          });
        }
        return json(200, {});
      },
      now: () => clock,
    });

    const staleA = auth.accessToken();
    await waitForGate(gates);

    // Re-auth without Disconnect — must not leave A's promise pinned.
    await auth.connect();
    clock += 100_000;
    const bRefresh = auth.accessToken();
    for (let i = 0; i < 80 && gates.length < 2; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(refreshPosts.filter((rt) => rt === "B-refresh-1")).toHaveLength(1);
    expect(gates).toHaveLength(2);

    gates[1]!.resolve(
      json(200, {
        access_token: "B-access-2",
        refresh_token: "B-refresh-2",
        expires_in: 3600,
      }),
    );
    await expect(bRefresh).resolves.toBe("B-access-2");

    gates[0]!.resolve(
      json(200, {
        access_token: "A-access-2",
        refresh_token: "A-refresh-2",
        expires_in: 3600,
      }),
    );
    await expect(staleA).rejects.toMatchObject({
      failure: { kind: "not_authorized" },
    });
    expect((await tokenStore.load())?.accessToken).toBe("B-access-2");
  });

  it("does not resurrect tokens when async save settles after Disconnect", async () => {
    const nowMs = Date.parse("2026-12-04T12:00:00.000Z");
    let stored: SpotifyTokens | null = {
      accessToken: "A-access-1",
      refreshToken: "A-refresh-1",
      expiresAtMs: nowMs - 1,
    };
    let releaseSave: (() => void) | null = null;
    let onSaveStart!: () => void;
    const saveStarted = new Promise<void>((resolve) => {
      onSaveStart = resolve;
    });
    const asyncTokenStore: TokenStore = {
      async load() {
        return stored ? { ...stored } : null;
      },
      async save(tokens) {
        onSaveStart();
        await new Promise<void>((resolve) => {
          releaseSave = resolve;
        });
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
      fetch: async () =>
        json(200, {
          access_token: "A-access-2",
          refresh_token: "A-refresh-2",
          expires_in: 3600,
        }),
      now: () => nowMs,
    });

    const refreshPromise = auth.accessToken();
    await saveStarted;
    const disconnectP = auth.disconnect();
    releaseSave!();
    await disconnectP;
    await expect(refreshPromise).rejects.toMatchObject({
      failure: { kind: "not_authorized" },
    });
    expect(await auth.isAuthorized()).toBe(false);
    expect(await asyncTokenStore.load()).toBeNull();
  });
});
