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
  src/adapters/       # in-memory LearnerProfile + ContentCatalog (SQLite/Spotify later)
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

## Spotify limits (honest)

Sightline stores **metadata + practice linkage only** (track ids, titles, artists, album art URLs, duration, playlist membership).

- No ripping or caching Spotify audio locally
- No true offline Spotify playback
- Playback stays in the Spotify app / Android App Remote when online and authorized
- Premium + Spotify installed may be required for full App Remote control

## License

MIT — see [LICENSE](./LICENSE).
