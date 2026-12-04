import { describe, expect, it } from "vitest";
import { FakeSpotifyPort } from "./fake-spotify-port";
import { failureOf } from "./spotify/test-support";

describe("FakeSpotifyPort", () => {
  it("rejects the next call once with the failure given to failNext", async () => {
    const port = new FakeSpotifyPort();
    await port.authorize();
    port.failNext({ kind: "network" });

    expect(await failureOf(port.fetchLiked(5))).toEqual({ kind: "network" });
    expect(await port.fetchLiked(5)).toHaveLength(5);
  });

  it("does not offer playback, so the demo hides play controls", async () => {
    const port = new FakeSpotifyPort();

    expect(await port.isPlaybackAvailable()).toBe(false);
    expect(await failureOf(port.play("demo-track-01"))).toEqual({
      kind: "playback_unavailable",
    });
  });
});
