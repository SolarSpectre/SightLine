import { SpotifyError } from "../../domain";

/** Playback behind the live port, so App Remote can replace it without touching auth or import code. */
export interface SpotifyPlayback {
  play(trackId: string): Promise<void>;
  pause(): Promise<void>;
  isPlaybackAvailable(): Promise<boolean>;
}

export const NO_PLAYBACK: SpotifyPlayback = {
  play: async () => {
    throw new SpotifyError({ kind: "playback_unavailable" });
  },
  pause: async () => {
    throw new SpotifyError({ kind: "playback_unavailable" });
  },
  isPlaybackAvailable: async () => false,
};

/**
 * Opens the track in the Spotify app, falling back to the web player.
 * It hands playback to Spotify, so it cannot pause.
 */
export class DeepLinkPlayback implements SpotifyPlayback {
  private readonly openUrl: (url: string) => Promise<unknown>;
  private readonly tryAppFirst: boolean;

  constructor(deps: {
    openUrl: (url: string) => Promise<unknown>;
    /** False on web, where a `spotify:` link fails silently instead of rejecting. */
    tryAppFirst: boolean;
  }) {
    this.openUrl = deps.openUrl;
    this.tryAppFirst = deps.tryAppFirst;
  }

  async play(trackId: string): Promise<void> {
    const id = encodeURIComponent(trackId);
    if (this.tryAppFirst) {
      try {
        await this.openUrl(`spotify:track:${id}`);
        return;
      } catch {
        // Spotify app missing; the web player still works.
      }
    }
    try {
      await this.openUrl(`https://open.spotify.com/track/${id}`);
    } catch (cause) {
      throw new SpotifyError({ kind: "playback_unavailable" }, { cause });
    }
  }

  async pause(): Promise<void> {
    throw new SpotifyError({ kind: "playback_unavailable" });
  }

  async isPlaybackAvailable(): Promise<boolean> {
    return true;
  }
}
