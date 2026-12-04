import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isSpotifyError } from "../../domain";
import { createSpotifyAuth } from "./spotify-auth";
import type { FetchLike } from "./spotify-http";
import { InMemoryTokenStore } from "./token-store";
import type { PkceCrypto } from "./pkce";

const NOW = Date.parse("2026-12-04T12:00:00.000Z");
const TOKEN_FETCH_TIMEOUT_MS = 50;
const OBSERVE_MS = 1_500;

const pkceCrypto: PkceCrypto = {
  async randomBytes(n) {
    return new Uint8Array(randomBytes(n));
  },
  async sha256(input) {
    return new Uint8Array(createHash("sha256").update(input, "utf8").digest());
  },
};

type Outcome =
  | { status: "hung" }
  | { status: "fulfilled"; value: unknown }
  | { status: "rejected"; reason: unknown };

function expiredStore(): InMemoryTokenStore {
  return new InMemoryTokenStore({
    accessToken: "A-access-1",
    refreshToken: "A-refresh-1",
    expiresAtMs: NOW - 1,
  });
}

function authWith(tokenStore: InMemoryTokenStore, fetch: FetchLike) {
  return createSpotifyAuth({
    clientId: "cid",
    redirectUri: "sightline://spotify-auth",
    tokenStore,
    authBrowser: {
      async openAuthSession() {
        return { kind: "cancelled" };
      },
    },
    pkceCrypto,
    fetch,
    now: () => NOW,
    tokenFetchTimeoutMs: TOKEN_FETCH_TIMEOUT_MS,
  });
}

function json(status: number, body: unknown) {
  return {
    status,
    headers: { get: () => null },
    json: async () => body,
  };
}

function readAbortSignal(init: object | undefined): AbortSignal | undefined {
  if (init === undefined) {
    return undefined;
  }
  const value: unknown = Reflect.get(init, "signal");
  return value instanceof AbortSignal ? value : undefined;
}

async function tick(n = 5) {
  for (let i = 0; i < n; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

async function outcomeWithin(
  promise: Promise<unknown>,
  ms: number,
): Promise<Outcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const hung = new Promise<Outcome>((resolve) => {
    timer = setTimeout(() => resolve({ status: "hung" }), ms);
  });
  const settled: Promise<Outcome> = promise.then(
    (value): Outcome => ({ status: "fulfilled", value }),
    (reason: unknown): Outcome => ({ status: "rejected", reason }),
  );
  try {
    return await Promise.race([settled, hung]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function label(outcome: Outcome): string {
  if (outcome.status === "hung") {
    return "hung";
  }
  if (outcome.status === "fulfilled") {
    return "fulfilled";
  }
  return isSpotifyError(outcome.reason)
    ? outcome.reason.failure.kind
    : "rejected";
}

describe("token fetch timeout", () => {
  it("rejects a hung refresh so a queued disconnect can finish", async () => {
    const tokenStore = expiredStore();
    let seenSignal: AbortSignal | undefined;
    const auth = authWith(tokenStore, async (_url, init) => {
      seenSignal = readAbortSignal(init);
      return new Promise(() => undefined);
    });

    const access = auth.accessToken();
    await tick();
    expect(auth.isBusy()).toBe(true);
    const disconnect = auth.disconnect();
    const [accessOutcome, disconnectOutcome] = await Promise.all([
      outcomeWithin(access, OBSERVE_MS),
      outcomeWithin(disconnect, OBSERVE_MS),
    ]);

    expect({
      access: label(accessOutcome),
      disconnect: label(disconnectOutcome),
      busy: auth.isBusy(),
      stored: (await tokenStore.load())?.accessToken ?? null,
    }).toEqual({
      access: "timeout",
      disconnect: "fulfilled",
      busy: false,
      stored: null,
    });
    expect(seenSignal?.aborted).toBe(true);
  });

  it("maps an aborted token fetch to timeout", async () => {
    const auth = authWith(expiredStore(), async () => {
      throw new DOMException("The operation was aborted", "AbortError");
    });

    await expect(auth.accessToken()).rejects.toMatchObject({
      name: "SpotifyError",
      failure: { kind: "timeout" },
    });
    expect(auth.isBusy()).toBe(false);
  });

  it("keeps a transport failure as network", async () => {
    const auth = authWith(expiredStore(), async () => {
      throw new TypeError("Network request failed");
    });

    await expect(auth.accessToken()).rejects.toMatchObject({
      name: "SpotifyError",
      failure: { kind: "network" },
    });
    expect(auth.isBusy()).toBe(false);
  });

  it("returns a refreshed token when the endpoint answers before the deadline", async () => {
    const auth = authWith(expiredStore(), async () =>
      json(200, {
        access_token: "A-access-2",
        refresh_token: "A-refresh-2",
        expires_in: 3600,
      }),
    );

    await expect(auth.accessToken()).resolves.toBe("A-access-2");
    expect(auth.isBusy()).toBe(false);
  });
});
