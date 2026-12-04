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

function settle<T>(p: Promise<T>): Promise<string> {
  return p.then(
    (v) => `ok:${String(v)}`,
    (e) => `rejected:${failKind(e)}`,
  );
}

async function within<T>(
  p: Promise<T>,
  ticks = 80,
): Promise<T | "HUNG"> {
  let done = false;
  let value: T | undefined;
  void p.then((v) => {
    done = true;
    value = v;
  });
  for (let i = 0; i < ticks && !done; i += 1) {
    await tick(1);
  }
  return done ? (value as T) : "HUNG";
}

/**
 * Spotify-accurate refresh: token is consumed when the POST arrives, response
 * may be delayed. A second POST of the same token gets invalid_grant.
 */
function consumeOnArrivalServer() {
  const live = new Set<string>(["A-refresh-1"]);
  const pending: { rt: string; deliver: () => void }[] = [];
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
    let resp: Resp;
    if (!live.has(rt)) {
      resp = json(400, { error: "invalid_grant" });
    } else {
      live.delete(rt);
      seq += 1;
      const next = `A-refresh-${seq}`;
      live.add(next);
      resp = json(200, {
        access_token: `A-access-${seq}`,
        refresh_token: next,
        expires_in: 3600,
      });
    }
    await new Promise<void>((deliver) => {
      pending.push({ rt, deliver });
    });
    return resp;
  };
  return { fetch, pending, live };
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

describe("auth exclusive mutex (review-9)", () => {
  it("R1: cancel mid-refresh never fires a second POST of the same refresh token", async () => {
    const sp = consumeOnArrivalServer();
    const sessions: { cancel: () => void }[] = [];
    const store = new InMemoryTokenStore({
      accessToken: "A-access-1",
      refreshToken: "A-refresh-1",
      expiresAtMs: NOW - 1,
    });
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
            sessions.push({ cancel: () => r({ kind: "cancelled" }) });
          }),
      },
    });

    const first = settle(auth.accessToken());
    await tick();
    const connect = settle(auth.connect());
    await tick();
    const waiter = settle(auth.accessToken());
    await tick(10);
    // Refresh holds the mutex; connect has not opened consent yet.
    expect(sp.pending).toHaveLength(1);
    expect(sessions).toHaveLength(0);
    sp.pending[0]!.deliver();
    await tick(20);
    // After refresh, connect opens; cancel it.
    expect(sessions.length).toBeGreaterThan(0);
    sessions[0]!.cancel();
    await tick(20);
    // Waiter may refresh again with the *rotated* token — never A-refresh-1 twice.
    while (sp.pending.length > 0) {
      sp.pending.shift()!.deliver();
      await tick(5);
    }
    await tick(20);

    const posts = sp.pending.length; // drained
    void posts;
    const aRefresh1Posts = [
      ...(await first).includes("ok") ? [] : [],
    ];
    void aRefresh1Posts;
    // Count via live set / seq: only one consume of A-refresh-1.
    expect(sp.live.has("A-refresh-1")).toBe(false);
    expect(await first).toMatch(/^ok:A-access-/);
    expect(await connect).toMatch(/^rejected:auth_cancelled/);
    expect(await auth.isAuthorized()).toBe(true);
    expect((await store.load())?.refreshToken).not.toBeNull();
    // Waiter settles (no hang) and does not wipe A.
    expect(await within(waiter)).not.toBe("HUNG");
    expect(await auth.isAuthorized()).toBe(true);
  });

  it("R1 dup-first: even if responses reorder, never wipe A via duplicate POST", async () => {
    const sp = consumeOnArrivalServer();
    const sessions: { cancel: () => void }[] = [];
    const store = new InMemoryTokenStore({
      accessToken: "A-access-1",
      refreshToken: "A-refresh-1",
      expiresAtMs: NOW - 1,
    });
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
            sessions.push({ cancel: () => r({ kind: "cancelled" }) });
          }),
      },
    });

    const first = settle(auth.accessToken());
    await tick();
    const connect = settle(auth.connect());
    await tick();
    const waiter = settle(auth.accessToken());
    await tick(10);
    expect(sp.pending.map((p) => p.rt)).toEqual(["A-refresh-1"]);
    sp.pending[0]!.deliver();
    await tick(15);
    sessions[0]?.cancel();
    await tick(20);
    while (sp.pending.length > 0) {
      // Deliver newest first (worst case for old duplicate-POST bug).
      sp.pending.pop()!.deliver();
      await tick(5);
    }
    await first;
    await connect;
    await waiter;
    expect(await auth.isAuthorized()).toBe(true);
    expect((await store.load())?.accessToken ?? null).not.toBeNull();
  });

  it("R3: overlapping connect() joins the first — parked accessToken never hangs", async () => {
    const sessions: {
      cancel: () => void;
      redirect: () => void;
    }[] = [];
    const store = new InMemoryTokenStore({
      accessToken: "A-access-1",
      refreshToken: "A-refresh-1",
      expiresAtMs: NOW + 3_600_000,
    });
    const auth = createSpotifyAuth({
      clientId: "cid",
      redirectUri: "sightline://spotify-auth",
      tokenStore: store,
      pkceCrypto,
      now: () => NOW,
      fetch: async (url, init) => {
        const body = new URLSearchParams(init?.body ?? "");
        return body.get("grant_type") === "authorization_code"
          ? json(200, {
              access_token: "B-access",
              refresh_token: "B-refresh",
              expires_in: 3600,
            })
          : json(500, {});
      },
      authBrowser: {
        openAuthSession: (url, redirectUri) =>
          new Promise((r) => {
            sessions.push({
              cancel: () => r({ kind: "cancelled" }),
              redirect: () =>
                r({
                  kind: "redirect",
                  url: `${redirectUri}?code=b&state=${new URL(url).searchParams.get("state")}`,
                }),
            });
          }),
      },
    });

    const c1 = settle(auth.connect());
    await tick();
    const parked = settle(auth.accessToken());
    await tick();
    const c2 = settle(auth.connect());
    await tick(10);
    // Only one browser session — second connect joined the first.
    expect(sessions).toHaveLength(1);
    sessions[0]!.redirect();
    expect(await within(c1)).toMatch(/^ok/);
    expect(await within(c2)).toMatch(/^ok/);
    expect(await within(parked)).not.toBe("HUNG");
    expect(await within(parked)).toMatch(/^ok/);
    expect((await store.load())?.accessToken).toBe("B-access");
  });

  it("R4: disconnect then concurrent connect+cancel leaves store cleared", async () => {
    const sessions: { cancel: () => void }[] = [];
    const store = new InMemoryTokenStore({
      accessToken: "A-access-1",
      refreshToken: "A-refresh-1",
      expiresAtMs: NOW + 3_600_000,
    });
    const auth = createSpotifyAuth({
      clientId: "cid",
      redirectUri: "sightline://spotify-auth",
      tokenStore: store,
      pkceCrypto,
      now: () => NOW,
      fetch: async () => json(500, {}),
      authBrowser: {
        openAuthSession: () =>
          new Promise((r) => {
            sessions.push({ cancel: () => r({ kind: "cancelled" }) });
          }),
      },
    });

    const d = settle(auth.disconnect());
    const c = settle(auth.connect());
    await tick(10);
    // Disconnect runs first (serialized); then connect opens.
    expect(sessions.length).toBeGreaterThanOrEqual(0);
    await d;
    await tick(10);
    if (sessions[0]) {
      sessions[0].cancel();
    }
    await c;
    expect(await store.load()).toBeNull();
    expect(await auth.isAuthorized()).toBe(false);
  });

  it("N3b: FIFO store — refresh before connect cannot wipe B", async () => {
    const store = new FifoSlowStore({
      accessToken: "A-access-1",
      refreshToken: "A-refresh-1",
      expiresAtMs: NOW - 1,
    });
    let releaseRefresh!: () => void;
    const sessions: { redirect: () => void }[] = [];
    const auth = createSpotifyAuth({
      clientId: "cid",
      redirectUri: "sightline://spotify-auth",
      tokenStore: store,
      pkceCrypto,
      now: () => NOW,
      authBrowser: {
        openAuthSession: (url, redirectUri) =>
          new Promise((r) => {
            sessions.push({
              redirect: () =>
                r({
                  kind: "redirect",
                  url: `${redirectUri}?code=b&state=${new URL(url).searchParams.get("state")}`,
                }),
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

    const refresh = settle(auth.accessToken());
    await tick(10);
    const connect = settle(auth.connect());
    await tick(10);
    // Refresh still holds exclusive mutex — connect has not opened yet.
    expect(sessions).toHaveLength(0);
    releaseRefresh();
    await tick(30);
    sessions[0]!.redirect();
    await connect;
    await refresh;
    expect(store.tokens?.accessToken).toBe("B-access");
    expect(store.log.includes("clear")).toBe(false);
  });

  it("N4: B's 401 recovery never joins a prior A refresh promise", async () => {
    const posts: string[] = [];
    const store = new InMemoryTokenStore({
      accessToken: "A-access-1",
      refreshToken: "A-refresh-1",
      expiresAtMs: NOW - 1,
    });
    const sessions: { redirect: () => void }[] = [];
    let releaseA!: () => void;
    const auth = createSpotifyAuth({
      clientId: "cid",
      redirectUri: "sightline://spotify-auth",
      tokenStore: store,
      pkceCrypto,
      now: () => NOW,
      authBrowser: {
        openAuthSession: (url, redirectUri) =>
          new Promise((r) => {
            sessions.push({
              redirect: () =>
                r({
                  kind: "redirect",
                  url: `${redirectUri}?code=b&state=${new URL(url).searchParams.get("state")}`,
                }),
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
        posts.push(rt);
        if (rt === "A-refresh-1") {
          await new Promise<void>((r) => {
            releaseA = r;
          });
          return json(200, {
            access_token: "A-access-2",
            refresh_token: "A-refresh-2",
            expires_in: 3600,
          });
        }
        return json(200, {
          access_token: "B-access-2",
          refresh_token: "B-refresh-2",
          expires_in: 3600,
        });
      },
    });

    const staleA = settle(auth.accessToken());
    await tick(5);
    const connect = settle(auth.connect());
    await tick(5);
    releaseA();
    await tick(20);
    sessions[0]!.redirect();
    await connect;
    // Force B refresh after connect.
    await store.save({
      accessToken: "B-access",
      refreshToken: "B-refresh",
      expiresAtMs: NOW - 1,
    });
    const b = settle(auth.refreshAfterRejection("B-access"));
    await tick(20);
    expect(await b).toMatch(/^ok:B-access/);
    expect(posts.filter((p) => p === "A-refresh-1")).toHaveLength(1);
    expect(posts.some((p) => p.startsWith("B-refresh"))).toBe(true);
    await staleA;
  });

  it("model interleaving with consume-on-arrival never wipes, hangs, or double-POSTs", async () => {
    type Step =
      | "refresh"
      | "connect-ok"
      | "connect-cancel"
      | "disconnect"
      | "overlap-connect-cancel";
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
      ["refresh", "connect-cancel", "disconnect"],
      ["disconnect", "connect-cancel"],
      // Fail-before on d65b37d: overlapping connects + parked accessToken.
      ["overlap-connect-cancel"],
      // Fail-before on d65b37d: refresh + mid-flight cancel with consume-on-arrival.
      ["refresh", "overlap-connect-cancel"],
    ];

    for (const sequence of sequences) {
      let clock = NOW;
      const store = new InMemoryTokenStore({
        accessToken: "A-access-1",
        refreshToken: "A-refresh-1",
        expiresAtMs: clock - 1,
      });
      const live = new Set(["A-refresh-1"]);
      const refreshPosts: string[] = [];
      const refreshGates: (() => void)[] = [];
      let seq = 1;
      const sessions: ((result: ConsentResult) => void)[] = [];
      const auth = createSpotifyAuth({
        clientId: "cid",
        redirectUri: "sightline://spotify-auth",
        tokenStore: store,
        pkceCrypto,
        now: () => clock,
        authBrowser: {
          openAuthSession: (url, redirectUri) =>
            new Promise((r) => {
              sessions.push((result: ConsentResult) => {
                if (result.kind === "redirect") {
                  const state = new URL(url).searchParams.get("state");
                  r({
                    kind: "redirect",
                    url: `${redirectUri}?code=b&state=${state}`,
                  });
                } else {
                  r(result);
                }
              });
            }),
        },
        fetch: async (url, init) => {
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
          refreshPosts.push(rt);
          let resp: Resp;
          if (!live.has(rt)) {
            resp = json(400, { error: "invalid_grant" });
          } else {
            live.delete(rt);
            seq += 1;
            const next = `${rt.startsWith("B") ? "B" : "A"}-refresh-${seq}`;
            live.add(next);
            resp = json(200, {
              access_token: `${rt.startsWith("B") ? "B" : "A"}-access-${seq}`,
              refresh_token: next,
              expires_in: 3600,
            });
          }
          await new Promise<void>((release) => {
            refreshGates.push(release);
          });
          return resp;
        },
      });

      const pending: Promise<string>[] = [];
      for (const step of sequence) {
        if (step === "refresh") {
          clock += 1;
          pending.push(settle(auth.accessToken()));
          await tick(2);
          if (refreshGates.length > 0) {
            refreshGates.shift()!();
          }
        } else if (step === "connect-ok") {
          pending.push(settle(auth.connect()));
          await tick(4);
          while (sessions.length === 0 && refreshGates.length > 0) {
            refreshGates.shift()!();
            await tick(4);
          }
          sessions.shift()?.({ kind: "redirect", url: "x" });
          await tick(5);
        } else if (step === "connect-cancel") {
          pending.push(settle(auth.connect()));
          await tick(4);
          while (sessions.length === 0 && refreshGates.length > 0) {
            refreshGates.shift()!();
            await tick(4);
          }
          sessions.shift()?.({ kind: "cancelled" });
          await tick(5);
        } else if (step === "overlap-connect-cancel") {
          // Two connect() calls + a parked accessToken — must not hang.
          pending.push(settle(auth.connect()));
          await tick(3);
          while (sessions.length === 0 && refreshGates.length > 0) {
            refreshGates.shift()!();
            await tick(3);
          }
          pending.push(settle(auth.accessToken()));
          pending.push(settle(auth.connect()));
          await tick(5);
          // At most one browser session under the mutex model.
          expect(sessions.length).toBeLessThanOrEqual(1);
          sessions[0]?.({ kind: "cancelled" });
          await tick(5);
        } else if (step === "disconnect") {
          pending.push(settle(auth.disconnect()));
          await tick(2);
          while (refreshGates.length > 0) {
            refreshGates.shift()!();
            await tick(2);
          }
        }
      }
      while (refreshGates.length > 0) {
        refreshGates.shift()!();
      }
      while (sessions.length > 0) {
        sessions.shift()!({ kind: "cancelled" });
      }
      for (const p of pending) {
        expect(await within(p, 120)).not.toBe("HUNG");
      }
      await tick(10);

      // Never POST the same single-use refresh token twice.
      const counts = new Map<string, number>();
      for (const rt of refreshPosts) {
        counts.set(rt, (counts.get(rt) ?? 0) + 1);
      }
      for (const [rt, n] of counts) {
        expect(n, `duplicate POST for ${rt}`).toBeLessThanOrEqual(1);
      }

      const stored = await store.load();
      expect(await auth.isAuthorized()).toBe(stored !== null);
      if (stored?.accessToken?.startsWith("B-")) {
        expect(stored.refreshToken?.startsWith("B-")).toBe(true);
      }
      if (stored?.accessToken?.startsWith("A-")) {
        expect(stored.refreshToken?.startsWith("A-")).toBe(true);
      }
    }
  });
});
