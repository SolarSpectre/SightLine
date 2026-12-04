import { describe, expect, it } from "vitest";
import { clampRatio } from "../domain/motivation";
import { practiceStatusFor } from "../domain/song-target";
import {
  keyTempoLabel,
  songProgressLabel,
  spotifyFailureMessage,
} from "./songs-display";

describe("spotifyFailureMessage", () => {
  it("stays quiet when the learner cancels consent", () => {
    expect(spotifyFailureMessage({ kind: "auth_cancelled" })).toBeNull();
  });

  it("tells the learner how long to wait when rate limited", () => {
    expect(
      spotifyFailureMessage({ kind: "rate_limited", retryAfterMs: 12_400 }),
    ).toBe("Spotify is busy. Try again in 13 s.");
  });

  it("does not suggest waiting a few seconds when the quota is used up", () => {
    expect(spotifyFailureMessage({ kind: "quota_exceeded" })).toMatch(/later/);
  });

  it("says Spotify took too long when a request times out", () => {
    expect(spotifyFailureMessage({ kind: "timeout" })).toBe(
      "Spotify took too long to answer. Try again.",
    );
  });
});

describe("songProgressLabel", () => {
  it("labels each practice status", () => {
    expect(
      songProgressLabel({ practiceStatus: "queued", completionRatio: 0 }),
    ).toBe("Not started");
    expect(
      songProgressLabel({ practiceStatus: "active", completionRatio: 0.25 }),
    ).toBe("25% learned");
    expect(
      songProgressLabel({ practiceStatus: "finished", completionRatio: 1 }),
    ).toBe("Finished");
  });

  it("never shows 0% or 100% for a song still in progress", () => {
    expect(
      songProgressLabel({ practiceStatus: "active", completionRatio: 0.001 }),
    ).toBe("1% learned");
    expect(
      songProgressLabel({ practiceStatus: "active", completionRatio: 0.99 }),
    ).toBe("99% learned");
  });

  it("shows Finished after six two-hit thirds instead of 99% learned", () => {
    let ratio = 0;
    const delta = 0.25 * (2 / 3);
    for (let i = 0; i < 6; i += 1) {
      ratio = clampRatio(ratio + delta);
    }
    const status = practiceStatusFor(ratio);
    expect(
      songProgressLabel({ practiceStatus: status, completionRatio: ratio }),
    ).toBe("Finished");
  });
});

describe("keyTempoLabel", () => {
  it("joins key and tempo, or shows whichever is known", () => {
    expect(
      keyTempoLabel({ key: { pitchClass: 2, mode: "major" }, tempoBpm: 120 }),
    ).toBe("D major · 120 BPM");
    expect(keyTempoLabel({ key: { pitchClass: 9, mode: "minor" } })).toBe(
      "A minor",
    );
    expect(keyTempoLabel({})).toBeNull();
  });
});
