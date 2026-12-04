export type SpotifyTokens = {
  accessToken: string;
  refreshToken: string;
  /** Absolute epoch milliseconds, computed when the grant arrived. */
  expiresAtMs: number;
};

/** One value per save, so a store never holds an access token without its refresh token. */
export interface TokenStore {
  load(): Promise<SpotifyTokens | null>;
  save(tokens: SpotifyTokens): Promise<void>;
  clear(): Promise<void>;
}

export class InMemoryTokenStore implements TokenStore {
  private tokens: SpotifyTokens | null;

  constructor(initial: SpotifyTokens | null = null) {
    this.tokens = initial ? { ...initial } : null;
  }

  async load(): Promise<SpotifyTokens | null> {
    return this.tokens ? { ...this.tokens } : null;
  }

  async save(tokens: SpotifyTokens): Promise<void> {
    this.tokens = { ...tokens };
  }

  async clear(): Promise<void> {
    this.tokens = null;
  }
}

/** Parses a persisted token blob. Anything unreadable counts as no tokens. */
export function parseStoredTokens(raw: string | null): SpotifyTokens | null {
  if (raw === null) {
    return null;
  }
  try {
    const value: unknown = JSON.parse(raw);
    if (
      typeof value === "object" &&
      value !== null &&
      "accessToken" in value &&
      "refreshToken" in value &&
      "expiresAtMs" in value &&
      typeof value.accessToken === "string" &&
      value.accessToken.length > 0 &&
      typeof value.refreshToken === "string" &&
      value.refreshToken.length > 0 &&
      typeof value.expiresAtMs === "number" &&
      Number.isFinite(value.expiresAtMs)
    ) {
      return {
        accessToken: value.accessToken,
        refreshToken: value.refreshToken,
        expiresAtMs: value.expiresAtMs,
      };
    }
    return null;
  } catch {
    return null;
  }
}
