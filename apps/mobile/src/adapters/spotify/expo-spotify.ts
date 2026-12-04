import * as Crypto from "expo-crypto";
import * as WebBrowser from "expo-web-browser";
import { Linking, Platform } from "react-native";
import { SpotifyError } from "../../domain";
import type { SpotifyPort } from "../../ports";
import { DeepLinkPlayback } from "./deep-link-playback";
import type { AuthBrowser, PkceCrypto } from "./pkce";
import {
  InMemoryTokenStore,
  parseStoredTokens,
  type SpotifyTokens,
  type TokenStore,
} from "./token-store";
import { createWebApiSpotifyPort } from "./web-api-spotify-port";

const NATIVE_REDIRECT_URI = "sightline://spotify-auth";
const TOKEN_KEY = "sightline.spotify.tokens";

/** Live Spotify port for Expo. Only live mode calls this, so demo mode prepares no browser session. */
export function createExpoSpotifyPort(config: {
  clientId: string;
  redirectUri?: string;
}): SpotifyPort {
  // Closes the consent popup on web when this page is the redirect target.
  // A stale auth handle with no parent window must not crash app mount.
  try {
    WebBrowser.maybeCompleteAuthSession();
  } catch {
    // Swallow ERR_WEB_BROWSER_REDIRECT and similar completion noise.
  }
  const isWeb = Platform.OS === "web";
  return createWebApiSpotifyPort({
    clientId: config.clientId,
    redirectUri:
      config.redirectUri ??
      (isWeb ? `${window.location.origin}/spotify-auth` : NATIVE_REDIRECT_URI),
    // expo-secure-store has no web implementation; web tokens last until reload.
    tokenStore: isWeb ? new InMemoryTokenStore() : new SecureStoreTokenStore(),
    authBrowser: expoAuthBrowser,
    pkceCrypto: expoPkceCrypto,
    // Browsers reject fetch called with a `this` other than window.
    fetch: (url, init) => fetch(url, init),
    now: Date.now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    playback: new DeepLinkPlayback({
      openUrl: (url) => Linking.openURL(url),
      tryAppFirst: !isWeb,
    }),
  });
}

const expoPkceCrypto: PkceCrypto = {
  randomBytes: async (length) => {
    try {
      return await Crypto.getRandomBytesAsync(length);
    } catch (cause) {
      throw new SpotifyError({ kind: "unavailable" }, { cause });
    }
  },
  sha256: async (input) => {
    try {
      return new Uint8Array(
        await Crypto.digest(
          Crypto.CryptoDigestAlgorithm.SHA256,
          new TextEncoder().encode(input),
        ),
      );
    } catch (cause) {
      throw new SpotifyError({ kind: "unavailable" }, { cause });
    }
  },
};

const expoAuthBrowser: AuthBrowser = {
  async openAuthSession(authUrl, redirectUri) {
    let result: WebBrowser.WebBrowserAuthSessionResult;
    try {
      result = await WebBrowser.openAuthSessionAsync(authUrl, redirectUri);
    } catch (cause) {
      throw new SpotifyError({ kind: "auth_failed" }, { cause });
    }
    return result.type === "success"
      ? { kind: "redirect", url: result.url }
      : { kind: "cancelled" };
  },
};

/** Loads expo-secure-store on first use, so the module is never evaluated in demo mode or on web. */
class SecureStoreTokenStore implements TokenStore {
  async load(): Promise<SpotifyTokens | null> {
    try {
      const SecureStore = await import("expo-secure-store");
      return parseStoredTokens(await SecureStore.getItemAsync(TOKEN_KEY));
    } catch (cause) {
      throw new SpotifyError({ kind: "unavailable" }, { cause });
    }
  }

  async save(tokens: SpotifyTokens): Promise<void> {
    try {
      const SecureStore = await import("expo-secure-store");
      await SecureStore.setItemAsync(TOKEN_KEY, JSON.stringify(tokens));
    } catch (cause) {
      throw new SpotifyError({ kind: "unavailable" }, { cause });
    }
  }

  async clear(): Promise<void> {
    try {
      const SecureStore = await import("expo-secure-store");
      await SecureStore.deleteItemAsync(TOKEN_KEY);
    } catch (cause) {
      throw new SpotifyError({ kind: "unavailable" }, { cause });
    }
  }
}
