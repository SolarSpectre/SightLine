import { describe, expect, it } from "vitest";
import { isSpotifyError, type SpotifyFailure } from "../domain";
import { FakeSpotifyPort } from "./fake-spotify-port";

async function failureOf(promise: Promise<unknown>): Promise<SpotifyFailure> {
  const error = await promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (e: unknown) => e,
  );
  if (!isSpotifyError(error)) {
    throw error;
  }
  return error.failure;
}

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
