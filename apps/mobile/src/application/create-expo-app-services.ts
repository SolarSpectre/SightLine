import { createExpoSpotifyPort } from "../adapters/spotify/expo-spotify";
import type { AppServices } from "./create-app-services";
import { bootAppServices } from "./boot-app-services";
import { openAppSyncStore } from "./open-app-sync-store";
import { selectSpotifyPort } from "./select-spotify-port";

/**
 * App entry DI. The only application file that imports Expo-backed adapters,
 * so vitest never loads them. Expo inlines EXPO_PUBLIC_* only for literal reads.
 * Sync opens via platform modules (`open-app-sync-store[.web].ts`) so web export
 * never pulls expo-sqlite. Songs and progress survive reload.
 */
export function createExpoAppServices(): AppServices {
  const redirectUri =
    process.env.EXPO_PUBLIC_SPOTIFY_REDIRECT_URI?.trim() || undefined;
  return bootAppServices(openAppSyncStore, {
    spotify: selectSpotifyPort(
      process.env.EXPO_PUBLIC_SPOTIFY_CLIENT_ID,
      (clientId) => createExpoSpotifyPort({ clientId, redirectUri }),
    ),
  });
}
