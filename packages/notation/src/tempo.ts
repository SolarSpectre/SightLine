export function beatsToMs(beats: number, tempoBpm: number): number {
  if (tempoBpm <= 0) {
    throw new Error("tempoBpm must be positive");
  }
  return (beats * 60_000) / tempoBpm;
}
