import {
  SpotifyError,
  type SongKey,
  type SpotifyFailure,
  type SpotifyPlaylistMeta,
  type SpotifyTrackMeta,
} from "../domain";
import type { SpotifyPort } from "../ports";

export type FakeSpotifyLibrary = {
  liked: SpotifyTrackMeta[];
  playlists: { playlist: SpotifyPlaylistMeta; tracks: SpotifyTrackMeta[] }[];
};

function demoTrack(
  n: number,
  title: string,
  artist: string,
  minutes: number,
  key: SongKey,
  tempoBpm: number,
): SpotifyTrackMeta {
  const spotifyTrackId = `demo-track-${String(n).padStart(2, "0")}`;
  return {
    spotifyTrackId,
    uri: `spotify:track:${spotifyTrackId}`,
    title,
    artists: [artist],
    durationMs: Math.round(minutes * 60_000),
    key,
    tempoBpm,
  };
}

const odeToJoy = demoTrack(
  1,
  "Ode to Joy",
  "Ludwig van Beethoven",
  2.5,
  { pitchClass: 2, mode: "major" },
  120,
);
const twinkle = demoTrack(
  2,
  "Twinkle, Twinkle, Little Star",
  "Traditional",
  1.5,
  { pitchClass: 0, mode: "major" },
  100,
);
const canon = demoTrack(
  3,
  "Canon in D",
  "Johann Pachelbel",
  5,
  { pitchClass: 2, mode: "major" },
  60,
);
const furElise = demoTrack(
  4,
  "Für Elise",
  "Ludwig van Beethoven",
  3,
  { pitchClass: 9, mode: "minor" },
  72,
);
const amazingGrace = demoTrack(
  5,
  "Amazing Grace",
  "Traditional",
  3.5,
  { pitchClass: 7, mode: "major" },
  80,
);
const greensleeves = demoTrack(
  6,
  "Greensleeves",
  "Traditional",
  3,
  { pitchClass: 4, mode: "minor" },
  90,
);
const minuetInG = demoTrack(
  7,
  "Minuet in G",
  "Christian Petzold",
  2,
  { pitchClass: 7, mode: "major" },
  116,
);
const gymnopedie = demoTrack(
  8,
  "Gymnopédie No. 1",
  "Erik Satie",
  3.5,
  { pitchClass: 2, mode: "major" },
  70,
);
const scarborough = demoTrack(
  9,
  "Scarborough Fair",
  "Traditional",
  3,
  { pitchClass: 2, mode: "minor" },
  92,
);
const clairDeLune = demoTrack(
  10,
  "Clair de Lune",
  "Claude Debussy",
  5,
  { pitchClass: 1, mode: "major" },
  66,
);

/** Public-domain titles with key and tempo filled in and no image URLs, so the demo makes no network request. */
export const DEMO_SPOTIFY_LIBRARY: FakeSpotifyLibrary = {
  liked: [odeToJoy, canon, furElise, amazingGrace, gymnopedie, twinkle],
  playlists: [
    {
      playlist: {
        playlistId: "demo-playlist-piano",
        name: "Piano warm-ups",
        trackCount: 5,
      },
      tracks: [twinkle, minuetInG, furElise, gymnopedie, clairDeLune],
    },
    {
      playlist: {
        playlistId: "demo-playlist-choir",
        name: "Choir set",
        trackCount: 4,
      },
      tracks: [amazingGrace, scarborough, greensleeves, odeToJoy],
    },
  ],
};

/** Follows the live port's contract over a fixed library. Starts disconnected. */
export class FakeSpotifyPort implements SpotifyPort {
  private authorized = false;
  private pendingFailure: SpotifyFailure | null = null;

  constructor(
    private readonly library: FakeSpotifyLibrary = DEMO_SPOTIFY_LIBRARY,
  ) {}

  /** The next port call rejects with this failure, once. */
  failNext(failure: SpotifyFailure): void {
    this.pendingFailure = failure;
  }

  async authorize(): Promise<void> {
    this.takeFailure();
    this.authorized = true;
  }

  async isAuthorized(): Promise<boolean> {
    this.takeFailure();
    return this.authorized;
  }

  async disconnect(): Promise<void> {
    this.takeFailure();
    this.authorized = false;
  }

  async listPlaylists(): Promise<SpotifyPlaylistMeta[]> {
    this.requireAuthorized();
    return this.library.playlists.map(({ playlist }) => ({ ...playlist }));
  }

  async fetchLiked(limit: number): Promise<SpotifyTrackMeta[]> {
    this.requireAuthorized();
    return this.library.liked.slice(0, Math.max(0, limit)).map(cloneTrack);
  }

  async fetchPlaylistTracks(playlistId: string): Promise<SpotifyTrackMeta[]> {
    this.requireAuthorized();
    const entry = this.library.playlists.find(
      ({ playlist }) => playlist.playlistId === playlistId,
    );
    if (!entry) {
      throw new SpotifyError({ kind: "not_found" });
    }
    return entry.tracks.map(cloneTrack);
  }

  async play(_trackId: string): Promise<void> {
    this.takeFailure();
    throw new SpotifyError({ kind: "playback_unavailable" });
  }

  async pause(): Promise<void> {
    this.takeFailure();
    throw new SpotifyError({ kind: "playback_unavailable" });
  }

  async isPlaybackAvailable(): Promise<boolean> {
    this.takeFailure();
    return false;
  }

  private requireAuthorized(): void {
    this.takeFailure();
    if (!this.authorized) {
      throw new SpotifyError({ kind: "not_authorized" });
    }
  }

  private takeFailure(): void {
    const failure = this.pendingFailure;
    if (failure) {
      this.pendingFailure = null;
      throw new SpotifyError(failure);
    }
  }
}

function cloneTrack(track: SpotifyTrackMeta): SpotifyTrackMeta {
  return {
    ...track,
    artists: [...track.artists],
    key: track.key ? { ...track.key } : undefined,
  };
}
