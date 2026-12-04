export const SPOTIFY_AUTHORIZE_URL = "https://accounts.spotify.com/authorize";

export const SPOTIFY_SCOPES = [
  "user-library-read",
  "playlist-read-private",
  "playlist-read-collaborative",
] as const;

export interface PkceCrypto {
  randomBytes(length: number): Promise<Uint8Array>;
  /** SHA-256 of the input's UTF-8 bytes. */
  sha256(input: string): Promise<Uint8Array>;
}

export type AuthBrowserResult =
  | { kind: "redirect"; url: string }
  | { kind: "cancelled" };

/** Opens the consent page and resolves with the URL Spotify redirected to. */
export interface AuthBrowser {
  openAuthSession(
    authUrl: string,
    redirectUri: string,
  ): Promise<AuthBrowserResult>;
}

export type PkcePair = {
  codeVerifier: string;
  codeChallenge: string;
  state: string;
};

/** RFC 7636 S256: a 43-character verifier from 32 random bytes and its SHA-256 challenge. */
export async function createPkcePair(crypto: PkceCrypto): Promise<PkcePair> {
  const codeVerifier = base64Url(await crypto.randomBytes(32));
  const codeChallenge = base64Url(await crypto.sha256(codeVerifier));
  const state = base64Url(await crypto.randomBytes(16));
  return { codeVerifier, codeChallenge, state };
}

export function buildAuthorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
}): string {
  return `${SPOTIFY_AUTHORIZE_URL}?${formEncode({
    client_id: input.clientId,
    response_type: "code",
    redirect_uri: input.redirectUri,
    code_challenge_method: "S256",
    code_challenge: input.codeChallenge,
    state: input.state,
    scope: SPOTIFY_SCOPES.join(" "),
  })}`;
}

export type AuthCallbackOutcome =
  | { kind: "code"; code: string }
  | { kind: "cancelled" }
  | { kind: "failed" };

/** A callback whose `state` differs from the one issued is a failure, whatever else it says. */
export function parseAuthCallback(
  callbackUrl: string,
  expectedState: string,
): AuthCallbackOutcome {
  let params: Map<string, string>;
  try {
    params = queryParams(callbackUrl);
  } catch {
    return { kind: "failed" };
  }
  if (params.get("state") !== expectedState) {
    return { kind: "failed" };
  }
  const error = params.get("error");
  if (error === "access_denied") {
    return { kind: "cancelled" };
  }
  const code = params.get("code");
  if (error !== undefined || !code) {
    return { kind: "failed" };
  }
  return { kind: "code", code };
}

/** application/x-www-form-urlencoded, without relying on React Native's partial URLSearchParams. */
export function formEncode(params: Record<string, string>): string {
  return Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
}

function queryParams(url: string): Map<string, string> {
  const params = new Map<string, string>();
  const start = url.indexOf("?");
  if (start < 0) {
    return params;
  }
  const end = url.indexOf("#", start);
  const query = url.slice(start + 1, end < 0 ? undefined : end);
  for (const pair of query.split("&")) {
    if (pair === "") {
      continue;
    }
    const eq = pair.indexOf("=");
    const name = decodeFormComponent(eq < 0 ? pair : pair.slice(0, eq));
    const value = decodeFormComponent(eq < 0 ? "" : pair.slice(eq + 1));
    if (!params.has(name)) {
      params.set(name, value);
    }
  }
  return params;
}

function decodeFormComponent(text: string): string {
  return decodeURIComponent(text.replace(/\+/g, " "));
}

const BASE64URL =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function base64Url(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    out += BASE64URL.charAt(b0 >> 2);
    out += BASE64URL.charAt(((b0 & 3) << 4) | ((b1 ?? 0) >> 4));
    if (b1 !== undefined) {
      out += BASE64URL.charAt(((b1 & 15) << 2) | ((b2 ?? 0) >> 6));
    }
    if (b2 !== undefined) {
      out += BASE64URL.charAt(b2 & 63);
    }
  }
  return out;
}
