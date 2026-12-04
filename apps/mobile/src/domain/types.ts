import type { ISODateTime, SessionId, SkillId, UserId } from "./ids";

/** Supported practice instruments for MVP. */
export type Instrument = "piano" | "voice";

/**
 * Default daily practice goal in minutes.
 * Open decision default from architecture (10 vs 15): pick 15 until Joseph confirms.
 */
export const DEFAULT_DAILY_GOAL_MINUTES = 15;

/**
 * Notation clef scope for v1.
 * Open decision default: treble only until Joseph confirms bass / two-hand reading.
 */
export type Clef = "treble" | "bass";
export const DEFAULT_CLEF: Clef = "treble";

/**
 * Voice grading for MVP.
 * Open decision default: self-grade buttons; real pitch detection stays behind InputPort.
 */
export type VoiceGradingMode = "self_grade" | "pitch_detection";
export const DEFAULT_VOICE_GRADING: VoiceGradingMode = "self_grade";

/**
 * Account model for MVP.
 * Open decision default: device-local only (no cloud accounts yet).
 */
export type AccountMode = "device_local" | "signed_in";
export const DEFAULT_ACCOUNT_MODE: AccountMode = "device_local";

export type SkillEstimate = {
  skillId: SkillId;
  /** Elo-style rating; 1000 is a neutral starting point. */
  elo: number;
  samples: number;
  updatedAt: ISODateTime;
};

export type LearnerSnapshot = {
  userId: UserId;
  instrument: Instrument;
  estimates: SkillEstimate[];
  dailyGoalMinutes: number;
};

/** Pitch class 0..11 with 0 = C, as Spotify reports keys. */
export type SongKey = { pitchClass: number; mode: "major" | "minor" };

/**
 * Browse/import source for Spotify pickers.
 * Distinct from SongTarget.source (stable string union for SyncStore).
 */
export type SongBrowseSource =
  | { kind: "liked" }
  | { kind: "playlist"; playlistId: string };

/** @deprecated alias — prefer SongBrowseSource */
export type SongSource = SongBrowseSource;

/**
 * Imported song practice target.
 * Shape kept stable for SyncStore: string source + optional playlistId.
 * completionRatio is owned by MotivationLedger; store joins it on read.
 */
export type SongTarget = {
  spotifyTrackId: string;
  /** `spotify:track:<id>` when known. Never an audio URL. */
  uri?: string;
  title: string;
  artists: string[];
  imageUrl?: string;
  durationMs: number;
  key?: SongKey;
  tempoBpm?: number;
  source: "liked" | "playlist";
  playlistId?: string;
  /**
   * Last metadata write (import/re-import). Optional for older SyncStore blobs.
   * Peer-tab merge prefers the newer stamp so an idle tab cannot revert source.
   */
  updatedAt?: ISODateTime;
  practiceStatus: "queued" | "active" | "finished";
  /** 0..1; owned by MotivationLedger updates via events. */
  completionRatio: number;
};

/** Metadata a SongTargetStore holds without progress fields. */
export type SongTargetRecord = Omit<
  SongTarget,
  "practiceStatus" | "completionRatio"
>;

/** Single note or rest on a staff (pure data; rendering lives in packages/notation). */
export type NotationEvent = {
  /** MIDI pitch number; omit for rests. */
  pitchMidi?: number;
  /** Duration in quarter-note units (1 = quarter, 0.5 = eighth). */
  durationBeats: number;
  /** Start offset in beats from snippet start. */
  startBeat: number;
};

export type NotationSnippet = {
  clef: Clef;
  /** Key signature as count of sharps (positive) or flats (negative). */
  keySignature: number;
  timeSignature: { numerator: number; denominator: number };
  tempoBpm?: number;
  events: NotationEvent[];
};

export type AnswerModel =
  | { kind: "pitch_sequence"; pitchesMidi: number[] }
  | { kind: "interval"; semitones: number }
  | { kind: "rhythm"; durationsBeats: number[] }
  | { kind: "self_grade" };

export type InputSample =
  | { kind: "midi"; notes: { pitchMidi: number; atMs: number }[] }
  | { kind: "pitch"; hz: number[]; sampleRateHz: number }
  | { kind: "manual"; choice: "hit" | "miss" | "partial" };

export type DrillKind = "sight_reading" | "theory";

export type DrillSpec = {
  drillId: string;
  skillIds: SkillId[];
  instrument: Instrument;
  /** Adaptive difficulty of this drill on the elo scale. */
  targetElo: number;
  kind: DrillKind;
  notation: NotationSnippet;
  prompt: string;
  expected: AnswerModel;
};

export type Attempt = {
  drillId: string;
  at: ISODateTime;
  result: "hit" | "miss" | "partial";
  latencyMs?: number;
  raw?: InputSample;
};

export type PracticeSession = {
  sessionId: SessionId;
  startedAt: ISODateTime;
  instrument: Instrument;
  /** Optional link; theory drills need no song. */
  songTargetId?: string;
  planned: DrillSpec[];
  index: number;
  attempts: Attempt[];
};

export type PracticeEvent =
  | {
      type: "session_started";
      sessionId: SessionId;
      at: ISODateTime;
      songTargetId?: string;
    }
  | {
      type: "attempt_recorded";
      sessionId: SessionId;
      attempt: Attempt;
    }
  | {
      type: "session_completed";
      sessionId: SessionId;
      at: ISODateTime;
      minutes: number;
    }
  | {
      type: "song_progressed";
      songTargetId: string;
      delta: number;
      at: ISODateTime;
    };

export type DailyGoalState = {
  date: string; // YYYY-MM-DD in learner local timezone
  goalMinutes: number;
  completedMinutes: number;
  met: boolean;
};

export type StreakState = {
  current: number;
  best: number;
  lastMetDate: string | null;
};

export type MotivationState = {
  daily: DailyGoalState;
  streak: StreakState;
  /** songTargetId → completion ratio 0..1 */
  songCompletion: Record<string, number>;
};

/** Spotify track metadata as seen by ports (adapters map API → this). */
export type SpotifyTrackMeta = {
  spotifyTrackId: string;
  /** `spotify:track:<id>`. Opens the track in Spotify. Never an audio URL. */
  uri: string;
  title: string;
  artists: string[];
  imageUrl?: string;
  durationMs: number;
  key?: SongKey;
  tempoBpm?: number;
};

export type SpotifyPlaylistMeta = {
  playlistId: string;
  name: string;
  imageUrl?: string;
  trackCount: number;
};

export type PracticeMode = "sight_reading" | "theory" | "song_linked";
