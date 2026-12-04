import { describe, expect, it } from "vitest";
import {
  practiceStatusFor,
  toSongTarget,
  toSongTargetRecord,
} from "./song-target";
import type { SpotifyTrackMeta } from "./types";

const meta: SpotifyTrackMeta = {
  spotifyTrackId: "4uLU6hMCjMI75M1A2tKUQC",
  uri: "spotify:track:4uLU6hMCjMI75M1A2tKUQC",
  title: "Clair de Lune",
  artists: ["Claude Debussy", "Ivan Ilić"],
  imageUrl: "https://i.scdn.co/image/300",
  durationMs: 300_000,
  key: { pitchClass: 1, mode: "major" },
  tempoBpm: 66,
};

describe("practiceStatusFor", () => {
  it("is queued at 0, active between, finished at 1", () => {
    expect(practiceStatusFor(0)).toBe("queued");
    expect(practiceStatusFor(0.01)).toBe("active");
    expect(practiceStatusFor(0.99)).toBe("active");
    expect(practiceStatusFor(1)).toBe("finished");
    expect(practiceStatusFor(0.9999999999999999)).toBe("finished");
  });
});

describe("toSongTarget", () => {
  it("carries every metadata field, the source, and the ledger ratio", () => {
    const record = toSongTargetRecord(meta, {
      kind: "playlist",
      playlistId: "37i9dQZF1DX4sWSpwq3LiO",
    });

    expect(toSongTarget(record, 0.5)).toMatchObject({
      ...meta,
      source: "playlist",
      playlistId: "37i9dQZF1DX4sWSpwq3LiO",
      practiceStatus: "active",
      completionRatio: 0.5,
    });
    expect(record.updatedAt).toEqual(expect.any(String));
  });

  it("shares no nested object with the record it came from", () => {
    const record = toSongTargetRecord(meta, { kind: "liked" });
    const target = toSongTarget(record, 0);

    target.artists.push("Someone else");
    target.key!.pitchClass = 7;

    expect(record.artists).toEqual(["Claude Debussy", "Ivan Ilić"]);
    expect(record.key).toEqual({ pitchClass: 1, mode: "major" });
  });
});
