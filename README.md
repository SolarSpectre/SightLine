# Sightline

Android-first music theory practice app with a **sight-reading** daily loop for piano and voice learners. Difficulty adapts to your skill estimates. Optional practice targets come from Spotify playlists and liked songs. Motivation comes from daily goals, streaks, and finish-this-song progress.

## Architecture

**Practice-Core Hub:** one practice engine owns the active session. Catalog, Spotify metadata, learner model, motivation ledger, and sync are satellite ports with single state ownership each.

## Stack

- **Expo (React Native) + TypeScript**
- Expo Router for navigation
- SQLite (`expo-sqlite`) for local-first cache and outbox
- Staff rendering via SVG / Skia (later)

## Monorepo layout

```
apps/mobile/          # Expo app
  src/domain/         # pure types + helpers (elo, scoring, motivation, skills)
  src/ports/          # interfaces (PracticeEngine, SpotifyPort, …)
  src/adapters/       # in-memory adapters; spotify/ holds the Web API port
  src/application/    # InMemoryPracticeEngine wiring
  src/ui/             # screens only
  content/v1/         # MVP drill pack (~20 sight-reading + ~10 theory)
packages/notation/    # staff render helpers (placeholder)
```

### MVP defaults

- Voice grading: self-grade
- Accounts: device-local
- Clefs: treble only
- Daily goal: 15 minutes
- Default mixed plans: ≥60% sight-reading drills

### Develop

```bash
cd apps/mobile
npm install
npm run typecheck
npm run lint
npm run test
npm start
```

From the repo root (npm workspaces):

```bash
npm install
npm test
npm run typecheck
npm run lint
```

## Spotify import

The **Songs** screen imports tracks from your liked songs and playlists as song targets. Each song-linked practice session moves a song closer to finished. Four all-hit sessions finish one.

With no client id, the app uses a built-in demo library and shows a **Demo library** badge. The demo needs no Spotify account and makes no network request. Run it with:

```bash
cd apps/mobile
npm run web
```

### Connect a real Spotify account

Sightline uses Authorization Code with PKCE, so it needs a client id and no client secret.

1. Sign in to the [Spotify developer dashboard](https://developer.spotify.com/dashboard) with a Premium account. Development Mode apps stop working without Premium.
2. Create an app and select **Web API**.
3. Add the redirect URI `sightline://spotify-auth` for Android builds and `http://127.0.0.1:8081/spotify-auth` for Expo web.
4. Under **User Management**, add the Spotify email of each tester. Development Mode allows 5. Other accounts get "This Spotify account can't open that".
5. Copy `apps/mobile/.env.example` to `apps/mobile/.env.local` and set `EXPO_PUBLIC_SPOTIFY_CLIENT_ID`.
6. For Android, run a development build with `npx expo run:android`. Expo Go cannot receive the `sightline://` redirect.
7. For web, run `npm run web` and open `http://127.0.0.1:8081`. Spotify refuses `localhost` redirect URIs.

If the consent page shows `INVALID_CLIENT: Insecure redirect URI`, register an HTTPS redirect URI and set `EXPO_PUBLIC_SPOTIFY_REDIRECT_URI` to it.

### What Sightline reads from Spotify

Sightline stores metadata and practice links only: track ids, `spotify:track:` URIs, titles, artists, album art URLs, durations, and the source playlist.

- It never downloads, rips, or caches Spotify audio.
- It has no offline Spotify playback. **Open in Spotify** hands the track to the Spotify app, or to the web player when the app is missing.
- It lists only playlists that you own or collaborate on. Spotify returns 403 for the tracks of any other playlist.
- It shows no key or tempo for real tracks. Spotify closed the audio-features endpoint to new apps in November 2024.
- Android keeps Spotify tokens in `expo-secure-store`. Web keeps tokens in memory, so a page reload signs you out of Spotify.
- Imported songs and finish-this-song progress persist via SyncStore (web `localStorage`, native Expo SQLite) across reloads.
- See [docs/spotify-setup.md](./docs/spotify-setup.md) for dashboard setup, redirect URIs, and troubleshooting.

## License

MIT — see [LICENSE](./LICENSE).
