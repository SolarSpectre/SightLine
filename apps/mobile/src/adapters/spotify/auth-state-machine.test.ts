import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createSpotifyAuth,
  SPOTIFY_TOKEN_URL,
} from "./spotify-auth";
import {
  InMemoryTokenStore,
  type SpotifyTokens,
  type TokenStore,
} from "./token-store";
import type { PkceCrypto } from "./pkce";

type Resp = {
  status: number;
  headers: { get: () => null };
  json: () => Promise<unknown>;
};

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

async function tick(n = 5) {
  for (let i = 0; i < n; i += 1) {
    await new Promise((r) => setTimeout(r, 0));
  }
}

const NOW = Date.parse("2026-12-04T12:00:00.000Z");

function failKind(e: unknown): string {
  return (e as { failure?: { kind?: string } }).failure?.kind ?? String(e);
}

/** Spotify PKCE rotation: each refresh token is single-use. */
function rotatingSpotify() {
  const live = new Set<string>(["A-refresh-1"]);
  const gates: { rt: string; release: () => void }[] = [];
  let seq = 1;
  const fetch = async (url: string, init?: { body?: string }): Promise<Resp> => {
    if (url !== SPOTIFY_TOKEN_URL) {
      return json(200, {});
    }
    const body = new URLSearchParams(init?.body ?? "");
    if (body.get("grant_type") === "authorization_code") {
      live.add("B-refresh");
      return json(200, {
        access_token: "B-access",
        refresh_token: "B-refresh",
        expires_in: 3600,
      });
    }
    const rt = body.get("refresh_token")!;
    await new Promise<void>((release) => {
      gates.push({ rt, release });
    });
    if (!live.has(rt)) {
      return json(400, { error: "invalid_grant" });
    }
    live.delete(rt);
    seq += 1;
    const next = `${rt.split("-")[0]}-refresh-${seq}`;
    live.add(next);
    return json(200, {
      access_token: `${rt.split("-")[0]}-access-${seq}`,
      refresh_token: next,
      expires_in: 3600,
    });
  };
  return { fetch, gates, live };
}

class FifoSlowStore implements TokenStore {
  tokens: SpotifyTokens | null;
  log: string[] = [];
  private chain: Promise<unknown> = Promise.resolve();
  constructor(t: SpotifyTokens) {
    this.tokens = { ...t };
  }
  private op<T>(name: string, fn: () => T): Promise<T> {
    const run = this.chain.then(async () => {
      await tick(2);
      this.log.push(name);
      return fn();
    });
    this.chain = run.catch(() => undefined);
    return run;
  }
  load() {
    return this.op("load", () => (this.tokens ? { ...this.tokens } : null));
  }
  save(t: SpotifyTokens) {
    return this.op(`save:${t.accessToken}`, () => {
      this.tokens = { ...t };
    });
  }
  clear() {
    return this.op("clear", () => {
      this.tokens = null;
    });
  }
}

describe("auth state machine (review-8)", () => {
  it("N1: cancelled consent during a rotating refresh keeps Account A", async () => {
    const sp = rotatingSpotify();
    const store = new InMemoryTokenStore({
      accessToken: "A-access-1",
      refreshToken: "A-refresh-1",
      expiresAtMs: NOW - 1,
    });
    let cancel!: () => void;
    const auth = createSpotifyAuth({
      clientId: "cid",
      redirectUri: "sightline://spotify-auth",
      tokenStore: store,
      pkceCrypto,
      now: () => NOW,
      fetch: sp.fetch,
      authBrowser: {
        openAuthSession: () =>
          new Promise((r) => {
            cancel = () => r({ kind: "cancelled" });
          }),
      },
    });

    const first = auth.accessToken().then(
      (t) => t,
      (e) => `rejected:${failKind(e)}`,
    );
    await tick();
    const connect = auth.connect().then(
      () => "connected",
      (e) => `rejected:${failKind(e)}`,
    );
    await tick();
    cancel();
    await connect;
    sp.gates.shift()!.release();
    await first;

    const second = auth.accessToken().then(
      (t) => t,
      (e) => `rejected:${failKind(e)}`,
    );
    await tick();
    if (sp.gates[0]) {
      sp.gates.shift()!.release();
    }
    await second;
    expect(await auth.isAuthorized()).toBe(true);
    expect((await store.load())?.refreshToken).not.toBeNull();
  });

  it("N3b: FIFO async store — consent-window refresh leaves B, never clears", async () => {
    const store = new FifoSlowStore({
      accessToken: "A-access-1",
      refreshToken: "A-refresh-1",
      expiresAtMs: NOW - 1,
    });
    let redirect!: () => void;
    let releaseRefresh!: () => void;
    let releaseExchange!: () => void;
    const auth = createSpotifyAuth({
      clientId: "cid",
      redirectUri: "sightline://spotify-auth",
      tokenStore: store,
      pkceCrypto,
      now: () => NOW,
      authBrowser: {
        openAuthSession: (url, redirectUri) =>
          new Promise((r) => {
            redirect = () =>
              r({
                kind: "redirect",
                url: `${redirectUri}?code=b&state=${new URL(url).searchParams.get("state")}`,
              });
          }),
      },
      fetch: async (url, init) => {
        if (url !== SPOTIFY_TOKEN_URL) {
          return json(200, {});
        }
        const body = new URLSearchParams(init?.body ?? "");
        if (body.get("grant_type") === "authorization_code") {
          await new Promise<void>((r) => {
            releaseExchange = r;
          });
          return json(200, {
            access_token: "B-access",
            refresh_token: "B-refresh",
            expires_in: 3600,
          });
        }
        await new Promise<void>((r) => {
          releaseRefresh = r;
        });
        return json(200, {
          access_token: "A-access-2",
          refresh_token: "A-refresh-2",
          expires_in: 3600,
        });
      },
    });

    const connect = auth.connect().then(
      () => "connected",
      (e) => `rejected:${failKind(e)}`,
    );
    await tick(10);
    // Mid-consent accessToken waits on the consent barrier (state machine).
    const refresh = auth.accessToken().then(
      (t) => t,
      (e) => `rejected:${failKind(e)}`,
    );
    await tick(20);
    redirect();
    await tick(20);
    releaseExchange();
    const connectResult = await connect;
    // After B is saved, release any A refresh that started before the barrier.
    releaseRefresh?.();
    await refresh;
    await tick(40);
    expect(connectResult).toBe("connected");
    expect(store.tokens?.accessToken).toBe("B-access");
    expect(store.log.includes("clear")).toBe(false);
  });

  it("N4: B's 401 recovery does not join A's mid-consent refresh promise", async () => {
    const gates: { rt: string; release: () => void }[] = [];
    const store = new InMemoryTokenStore({
      accessToken: "A-access-1",
      refreshToken: "A-refresh-1",
      expiresAtMs: NOW - 1,
    });
    let redirect!: () => void;
    const auth = createSpotifyAuth({
      clientId: "cid",
      redirectUri: "sightline://spotify-auth",
      tokenStore: store,
      pkceCrypto,
      now: () => NOW,
      authBrowser: {
        openAuthSession: (url, redirectUri) =>
          new Promise((r) => {
            redirect = () =>
              r({
                kind: "redirect",
                url: `${redirectUri}?code=b&state=${new URL(url).searchParams.get("state")}`,
              });
          }),
      },
      fetch: async (url, init) => {
        if (url !== SPOTIFY_TOKEN_URL) {
          return json(200, {});
        }
        const body = new URLSearchParams(init?.body ?? "");
        if (body.get("grant_type") === "authorization_code") {
          return json(200, {
            access_token: "B-access",
            refresh_token: "B-refresh",
            expires_in: 3600,
          });
        }
        const rt = body.get("refresh_token")!;
        await new Promise<void>((release) => {
          gates.push({ rt, release });
        });
        return json(200, {
          access_token: `${rt}-new-access`,
          refresh_token: `${rt}-next`,
          expires_in: 3600,
        });
      },
    });

    const connect = auth.connect();
    await tick();
    const staleA = auth.accessToken().catch((e) => `rejected:${failKind(e)}`);
    await tick();
    redirect();
    await connect;
    const b = auth.refreshAfterRejection("B-access").then(
      (t) => t,
      (e) => `rejected:${failKind(e)}`,
    );
    await tick();
    gates.forEach((g) => g.release());
    const bRecovery = await b;
    await staleA;
    expect(String(bRecovery)).not.toMatch(/^rejected/);
    expect((await store.load())?.accessToken).toMatch(/^B/);
  });

  it("model interleaving: connect/cancel/disconnect/refresh never leaves mixed-account wipe", async () => {
    type Step = "refresh" | "connect-ok" | "connect-cancel" | "disconnect";
    type ConsentResult =
      | { kind: "cancelled" }
      | { kind: "redirect"; url: string };
    const sequences: Step[][] = [
      ["refresh", "disconnect"],
      ["refresh", "connect-ok"],
      ["refresh", "connect-cancel"],
      ["connect-ok", "refresh"],
      ["connect-cancel", "refresh"],
      ["refresh", "connect-ok", "disconnect"],
      ["connect-ok", "disconnect", "refresh"],
      ["refresh", "connect-cancel", "refresh"],
    ];

    for (const sequence of sequences) {
      let clock = NOW;
      const store = new InMemoryTokenStore({
        accessToken: "A-access-1",
        refreshToken: "A-refresh-1",
        expiresAtMs: clock - 1,
      });
      const refreshGates: (() => void)[] = [];
      const consent = {
        settle: null as null | ((result: ConsentResult) => void),
      };
      const auth = createSpotifyAuth({
        clientId: "cid",
        redirectUri: "sightline://spotify-auth",
        tokenStore: store,
        pkceCrypto,
        now: () => clock,
        authBrowser: {
          openAuthSession: (url, redirectUri) =>
            new Promise((r) => {
              consent.settle = (result: ConsentResult) => {
                if (result.kind === "redirect") {
                  const state = new URL(url).searchParams.get("state");
                  r({
                    kind: "redirect",
                    url: `${redirectUri}?code=b&state=${state}`,
                  });
                } else {
                  r(result);
                }
              };
            }),
        },
        fetch: async (url, init) => {
          if (url !== SPOTIFY_TOKEN_URL) {
            return json(200, {});
          }
          const body = new URLSearchParams(init?.body ?? "");
          if (body.get("grant_type") === "authorization_code") {
            return json(200, {
              access_token: "B-access",
              refresh_token: "B-refresh",
              expires_in: 3600,
            });
          }
          await new Promise<void>((release) => {
            refreshGates.push(release);
          });
          const rt = body.get("refresh_token") ?? "A-refresh-1";
          return json(200, {
            access_token: `${rt}-new`,
            refresh_token: `${rt}-next`,
            expires_in: 3600,
          });
        },
      });

      const pending: Promise<unknown>[] = [];
      for (const step of sequence) {
        if (step === "refresh") {
          clock += 1;
          pending.push(auth.accessToken().catch(() => undefined));
          await tick(2);
          if (refreshGates.length > 0) {
            refreshGates.shift()!();
          }
        } else if (step === "connect-ok") {
          pending.push(auth.connect().catch(() => undefined));
          await tick(2);
          consent.settle?.({ kind: "redirect", url: "x" });
          consent.settle = null;
          await tick(5);
        } else if (step === "connect-cancel") {
          pending.push(auth.connect().catch(() => undefined));
          await tick(2);
          consent.settle?.({ kind: "cancelled" });
          consent.settle = null;
          await tick(5);
        } else if (step === "disconnect") {
          pending.push(auth.disconnect().catch(() => undefined));
          await tick(2);
        }
      }
      while (refreshGates.length > 0) {
        refreshGates.shift()!();
      }
      if (consent.settle) {
        consent.settle({ kind: "cancelled" });
      }
      await Promise.all(pending);
      await tick(10);

      const stored = await store.load();
      expect(await auth.isAuthorized()).toBe(stored !== null);
      if (stored?.refreshToken === "B-refresh") {
        expect(stored.accessToken).toBe("B-access");
      }
      if (stored === null) {
        expect(await auth.isAuthorized()).toBe(false);
      }
    }
  });
});
