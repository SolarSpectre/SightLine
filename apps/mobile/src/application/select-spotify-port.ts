import { FakeSpotifyPort } from "../adapters";
import type { SpotifyPort } from "../ports";

export type SpotifySelection = { mode: "live" | "demo"; port: SpotifyPort };

export function demoSpotify(): SpotifySelection {
  return { mode: "demo", port: new FakeSpotifyPort() };
}

/** The one place that decides live versus demo. A blank client id never builds the live port. */
export function selectSpotifyPort(
  clientId: string | undefined,
  createLive: (clientId: string) => SpotifyPort,
): SpotifySelection {
  const trimmed = clientId?.trim() ?? "";
  return trimmed === ""
    ? demoSpotify()
    : { mode: "live", port: createLive(trimmed) };
}
