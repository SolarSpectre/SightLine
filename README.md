# Sightline

Android-first music theory practice app with a **sight-reading** daily loop for piano and voice learners. Difficulty adapts to your skill estimates. Optional practice targets come from Spotify playlists and liked songs. Motivation comes from daily goals, streaks, and finish-this-song progress.

## Architecture

**Practice-Core Hub:** one practice engine owns the active session. Catalog, Spotify metadata, learner model, motivation ledger, and sync are satellite ports with single state ownership each.

## Stack

- **Expo (React Native) + TypeScript**
- Expo Router for navigation
- SQLite (`expo-sqlite`) for local-first cache and outbox
- Staff rendering via SVG / Skia (later)

Monorepo layout (coming next):

```
apps/mobile/          # Expo app
  src/domain/         # pure types + helpers
  src/ports/          # interfaces
  src/adapters/       # SQLite, Spotify, input stubs
  src/application/    # PracticeEngine wiring
  src/ui/             # screens only
packages/notation/    # staff render helpers
```

## Spotify limits (honest)

Sightline stores **metadata + practice linkage only** (track ids, titles, artists, album art URLs, duration, playlist membership).

- No ripping or caching Spotify audio locally
- No true offline Spotify playback
- Playback stays in the Spotify app / Android App Remote when online and authorized
- Premium + Spotify installed may be required for full App Remote control

## License

MIT — see [LICENSE](./LICENSE).
