# Set up Spotify import

Sightline imports liked songs and playlist tracks as song targets on the **Songs** screen. It uses Authorization Code with PKCE, so it needs a public client id and no client secret.

You can skip this setup. With no client id, Sightline runs a built-in demo library, labels it **Demo library**, and sends no request to Spotify.

## Create the Spotify app

1. Sign in to the [Spotify developer dashboard](https://developer.spotify.com/dashboard) with a Premium account. Development Mode apps stop working without Premium.
2. Create an app and select **Web API**. Sightline needs neither the Android SDK nor App Remote for import.
3. Add these redirect URIs under **Settings**, exactly as written:

| Platform | Redirect URI |
| --- | --- |
| Android development and release builds | `sightline://spotify-auth` |
| Expo web | `http://127.0.0.1:8081/spotify-auth` |

4. Under **User Management**, add the Spotify email of each tester. Development Mode allows 5 testers.
5. Copy the **Client ID**.

## Configure the app

1. Copy `apps/mobile/.env.example` to `apps/mobile/.env.local`. Git ignores `.env.local`.
2. Set the client id:

```bash
EXPO_PUBLIC_SPOTIFY_CLIENT_ID=your_client_id
# Optional. Must match a redirect URI from the dashboard.
# EXPO_PUBLIC_SPOTIFY_REDIRECT_URI=https://your.app/spotify-auth
```

3. Restart the Expo dev server. Expo inlines `EXPO_PUBLIC_*` values when it bundles.

## Run it

- For Android, run a development build with `npx expo run:android`. Expo Go cannot receive the `sightline://` redirect.
- For web, run `npm run web` in `apps/mobile` and open `http://127.0.0.1:8081`. Spotify refuses `localhost` redirect URIs.

Sightline asks for three scopes: `user-library-read`, `playlist-read-private`, and `playlist-read-collaborative`.

## Fix common problems

| What you see | Cause | Fix |
| --- | --- | --- |
| `INVALID_CLIENT: Insecure redirect URI` on the consent page | Spotify refused the custom scheme for a new app | Register an HTTPS redirect URI and set `EXPO_PUBLIC_SPOTIFY_REDIRECT_URI` to it |
| "This Spotify account can't open that" | The account is not on the **User Management** list, or the playlist belongs to someone else | Add the tester's email, or pick a playlist you own or collaborate on |
| "Spotify's limit for this app is used up" | The Development Mode quota ran out | Wait and try later. Retrying right away does not help |
| "Spotify is busy. Try again in N s." | The rolling rate limit | Wait for the countdown |
| "Spotify signed you out" | The refresh token expired or was revoked | Tap **Connect Spotify** again |
| Signed out after a page reload on web | Web keeps Spotify **tokens** in memory | Connect again. Android keeps tokens in `expo-secure-store` |
| Could not load your library / Retry | A transient library or native-store failure | Tap **Retry**, or **Disconnect** and connect again |

## Limits

- Sightline stores metadata and practice links only: track ids, `spotify:track:` URIs, titles, artists, album art URLs, durations, and the source playlist.
- Sightline never downloads, rips, or caches Spotify audio, and it has no offline Spotify playback.
- **Open in Spotify** hands the track to the Spotify app, or to the web player when the app is missing.
- Playlist tracks come from `GET /playlists/{id}/items`, which works only for playlists you own or collaborate on.
- Real tracks show no key or tempo. Spotify closed the audio-features endpoint to new apps in November 2024. The demo library fills both.
- Imported songs and finish-this-song progress persist via SyncStore (web `localStorage`, native Expo SQLite) across reloads. Spotify tokens on web stay in memory and do not survive a reload.
