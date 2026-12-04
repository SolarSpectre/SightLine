/**
 * Placeholder for staff render + NotationSnippet helpers.
 * Keep this package pure; no React Native imports here.
 * Full NotationSnippet types live in apps/mobile/src/domain until this package grows.
 */

export function beatsToMs(beats: number, tempoBpm: number): number {
  if (tempoBpm <= 0) {
    throw new Error("tempoBpm must be positive");
  }
  return (beats * 60_000) / tempoBpm;
}
