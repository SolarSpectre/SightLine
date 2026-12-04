import { describe, expect, it } from "vitest";
import { createAppServices } from "./create-app-services";

describe("createAppServices", () => {
  it("runs a piano sight-reading loop that updates the ledger on end", async () => {
    let now = Date.parse("2026-04-04T12:00:00.000Z");
    const { engine, ledger } = createAppServices({
      today: "2026-04-04",
      defaultDrillCount: 2,
      now: () => new Date(now),
    });

    expect(ledger.today().completedMinutes).toBe(0);

    const session = await engine.startSession({
      instrument: "piano",
      mode: "sight_reading",
      minutes: 2,
    });
    expect(session.planned.length).toBeGreaterThan(0);

    const drill = session.planned[0]!;
    const expected =
      drill.expected.kind === "pitch_sequence"
        ? drill.expected.pitchesMidi
        : [60];

    now += 30_000;
    await engine.submitAttempt({
      drillId: drill.drillId,
      result: "hit",
      raw: {
        kind: "midi",
        notes: expected.map((pitchMidi, i) => ({
          pitchMidi,
          atMs: i * 100,
        })),
      },
    });

    const after = engine.current();
    expect(after?.attempts[0]?.result).toBe("hit");

    while (
      engine.current() &&
      engine.current()!.index < engine.current()!.planned.length
    ) {
      const cur = engine.current()!;
      const d = cur.planned[cur.index]!;
      await engine.submitAttempt({
        drillId: d.drillId,
        result: "miss",
        raw: { kind: "manual", choice: "miss" },
      });
    }

    now += 30_000;
    await engine.endSession();
    expect(engine.current()).toBeNull();
    expect(ledger.today().completedMinutes).toBeCloseTo(1, 5);
  });

  it("defaults to the demo Spotify library and imports picked songs", async () => {
    const { spotify, importTargets, songs } = createAppServices();
    expect(spotify.mode).toBe("demo");

    await spotify.port.authorize();
    const browsed = await importTargets.browse({ kind: "liked" });
    const picked = browsed.tracks.slice(0, 2).map((t) => t.spotifyTrackId);
    importTargets.importPicked(browsed, picked);

    expect(songs.list().map((t) => t.spotifyTrackId)).toEqual(picked);
  });

  it("finishes a song after four all-hit song_linked sessions", async () => {
    const { spotify, importTargets, songs, engine } = createAppServices({
      today: "2026-12-04",
    });
    await spotify.port.authorize();
    const browsed = await importTargets.browse({ kind: "liked" });
    const [target] = importTargets.importPicked(browsed, [
      browsed.tracks[0]!.spotifyTrackId,
    ]);
    const songTargetId = target!.spotifyTrackId;

    async function practiceSong() {
      await engine.startSession({
        instrument: "voice",
        mode: "song_linked",
        songTargetId,
      });
      while (engine.current()!.index < engine.current()!.planned.length) {
        const cur = engine.current()!;
        await engine.submitAttempt({
          drillId: cur.planned[cur.index]!.drillId,
          result: "hit",
          raw: { kind: "manual", choice: "hit" },
        });
      }
      await engine.endSession();
    }

    await practiceSong();
    expect(songs.get(songTargetId)).toMatchObject({
      completionRatio: 0.25,
      practiceStatus: "active",
    });

    await practiceSong();
    await practiceSong();
    await practiceSong();
    expect(songs.get(songTargetId)).toMatchObject({
      completionRatio: 1,
      practiceStatus: "finished",
    });
  });

  it("does not finish a song from four one-hit early Exits", async () => {
    const { spotify, importTargets, songs, engine } = createAppServices({
      today: "2026-12-04",
      defaultDrillCount: 4,
    });
    await spotify.port.authorize();
    const browsed = await importTargets.browse({ kind: "liked" });
    const [target] = importTargets.importPicked(browsed, [
      browsed.tracks[0]!.spotifyTrackId,
    ]);
    const songTargetId = target!.spotifyTrackId;
    const ratios: number[] = [];

    for (let i = 0; i < 4; i += 1) {
      await engine.startSession({
        instrument: "voice",
        mode: "song_linked",
        songTargetId,
      });
      const cur = engine.current()!;
      expect(cur.planned.length).toBe(4);
      await engine.submitAttempt({
        drillId: cur.planned[0]!.drillId,
        result: "hit",
        raw: { kind: "manual", choice: "hit" },
      });
      await engine.endSession();
      ratios.push(songs.get(songTargetId)!.completionRatio);
    }

    expect(ratios).toEqual([0.0625, 0.125, 0.1875, 0.25]);
    expect(songs.get(songTargetId)).toMatchObject({
      completionRatio: 0.25,
      practiceStatus: "active",
    });
  });
});
