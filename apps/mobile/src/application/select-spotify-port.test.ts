import { describe, expect, it } from "vitest";
import { FakeSpotifyPort } from "../adapters";
import type { SpotifyPort } from "../ports";
import { selectSpotifyPort } from "./select-spotify-port";

function recordingFactory() {
  const calls: string[] = [];
  const live = new FakeSpotifyPort();
  const createLive = (clientId: string): SpotifyPort => {
    calls.push(clientId);
    return live;
  };
  return { calls, live, createLive };
}

describe("selectSpotifyPort", () => {
  it.each([undefined, "", "   "])(
    "uses the demo library and never builds the live port for client id %j",
    (clientId) => {
      const { calls, createLive } = recordingFactory();

      const selection = selectSpotifyPort(clientId, createLive);

      expect(selection.mode).toBe("demo");
      expect(selection.port).toBeInstanceOf(FakeSpotifyPort);
      expect(calls).toEqual([]);
    },
  );

  it("builds the live port once with the trimmed client id", () => {
    const { calls, live, createLive } = recordingFactory();

    const selection = selectSpotifyPort(" abc123 ", createLive);

    expect(selection).toEqual({ mode: "live", port: live });
    expect(calls).toEqual(["abc123"]);
  });
});
