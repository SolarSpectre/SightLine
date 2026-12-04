import {
  asSessionId,
  asSkillId,
  averageElo,
  cloneAttempt,
  cloneDrillSpec,
  clonePracticeEvent,
  cloneSession,
  deepFreeze,
  nowISO,
  scoreAnswer,
  selectSkillFocus,
  songProgressDelta,
  type Attempt,
  type Instrument,
  type PracticeEvent,
  type PracticeMode,
  type PracticeSession,
  type SkillId,
} from "../domain";
import type { ContentCatalog, LearnerProfile, PracticeEngine } from "../ports";

export type PracticeEngineOptions = {
  /** Default drill count when `minutes` is omitted. */
  defaultDrillCount?: number;
  /** Approximate drills planned per requested minute. */
  drillsPerMinute?: number;
  /** Cap planned drills per session. */
  maxDrills?: number;
  /** Clock override for tests. */
  now?: () => Date;
  /** Optional PracticeEvent sink (MotivationLedger wiring later). */
  onEvent?: (event: PracticeEvent) => void;
  /** Override known skills for focus selection. */
  knownSkills?: readonly SkillId[];
};

/**
 * PracticeEngine — sole owner of the active session.
 * Depends only on ContentCatalog + LearnerProfile ports.
 */
export class InMemoryPracticeEngine implements PracticeEngine {
  private session: PracticeSession | null = null;
  private readonly events: PracticeEvent[] = [];
  private readonly defaultDrillCount: number;
  private readonly drillsPerMinute: number;
  private readonly maxDrills: number;
  private readonly now: () => Date;
  private readonly onEvent?: (event: PracticeEvent) => void;
  private readonly knownSkills?: readonly SkillId[];

  constructor(
    private readonly learner: LearnerProfile,
    private readonly catalog: ContentCatalog,
    options: PracticeEngineOptions = {},
  ) {
    this.defaultDrillCount = options.defaultDrillCount ?? 8;
    this.drillsPerMinute = options.drillsPerMinute ?? 1;
    this.maxDrills = options.maxDrills ?? 20;
    this.now = options.now ?? (() => new Date());
    this.onEvent = options.onEvent;
    this.knownSkills = options.knownSkills;
  }

  current(): PracticeSession | null {
    return this.session ? deepFreeze(cloneSession(this.session)) : null;
  }

  /** Events emitted this process lifetime (test / future SyncStore outbox). */
  drainedEvents(): readonly PracticeEvent[] {
    return this.events.map((e) => deepFreeze(clonePracticeEvent(e)));
  }

  async startSession(input: {
    instrument: Instrument;
    mode: PracticeMode;
    songTargetId?: string;
    minutes?: number;
  }): Promise<PracticeSession> {
    if (this.session) {
      throw new Error(
        "A practice session is already active; call endSession() first",
      );
    }

    validateStartInput(input);

    // Plan against current learner state before mutating instrument.
    const snapshot = this.learner.get();
    const focusMode: PracticeMode =
      input.mode === "song_linked" ? "song_linked" : input.mode;
    const known =
      this.knownSkills ??
      skillsFromCatalog(this.catalog, input.instrument);
    const skillFocus = selectSkillFocus(
      snapshot,
      focusMode,
      4,
      known,
    );
    const difficultyBand = averageElo(snapshot, skillFocus);
    const count = planDrillCount(
      input.minutes,
      this.defaultDrillCount,
      this.drillsPerMinute,
      this.maxDrills,
    );

    const plan =
      input.mode === "theory"
        ? "theory"
        : input.mode === "sight_reading"
          ? "sight_reading"
          : input.mode === "song_linked"
            ? "mixed"
            : "mixed";

    const planned = this.catalog.pickDrills({
      instrument: input.instrument,
      skillFocus,
      count,
      difficultyBand,
      plan,
    });

    if (planned.length === 0) {
      throw new Error(
        `No drills available for instrument=${input.instrument} mode=${input.mode}`,
      );
    }

    // Mutate learner only after planning succeeds.
    this.learner.setInstrument(input.instrument);
    this.learner.registerDrills(planned);

    const startedAt = nowISO(this.now());
    const sessionId = asSessionId(
      `session-${startedAt}-${Math.random().toString(36).slice(2, 8)}`,
    );

    this.session = {
      sessionId,
      startedAt,
      instrument: input.instrument,
      songTargetId: input.songTargetId,
      planned: planned.map(cloneDrillSpec),
      index: 0,
      attempts: [],
    };

    try {
      this.emit({
        type: "session_started",
        sessionId,
        at: startedAt,
        songTargetId: input.songTargetId,
      });
    } catch (error) {
      // Roll back so a rejecting onEvent (shape / quota) cannot wedge retries.
      this.session = null;
      throw error;
    }

    return deepFreeze(cloneSession(this.session));
  }

  async submitAttempt(
    result: Omit<Attempt, "at">,
  ): Promise<PracticeSession> {
    if (!this.session) {
      throw new Error("No active practice session");
    }

    const currentDrill = this.session.planned[this.session.index];
    if (!currentDrill) {
      throw new Error("Session has no remaining drills");
    }
    if (result.drillId !== currentDrill.drillId) {
      throw new Error(
        `Attempt drillId ${result.drillId} does not match current drill ${currentDrill.drillId}`,
      );
    }

    const graded = gradeAttempt(currentDrill.expected, result);

    // Own a deep copy in the session; never share it with emitters/callers.
    const ownedAttempt = cloneAttempt({
      drillId: result.drillId,
      result: graded,
      latencyMs: result.latencyMs,
      raw: result.raw,
      at: nowISO(this.now()),
    });

    this.session = {
      ...this.session,
      attempts: [...this.session.attempts, ownedAttempt],
      index: Math.min(this.session.index + 1, this.session.planned.length),
    };

    this.learner.applyAttempts([cloneAttempt(ownedAttempt)]);
    this.emit({
      type: "attempt_recorded",
      sessionId: this.session.sessionId,
      attempt: ownedAttempt,
    });

    return deepFreeze(cloneSession(this.session));
  }

  async endSession(): Promise<PracticeSession> {
    if (!this.session) {
      throw new Error("No active practice session");
    }

    const endedAt = nowISO(this.now());
    const startedMs = Date.parse(this.session.startedAt);
    const endedMs = Date.parse(endedAt);
    const elapsedMs = Number.isFinite(startedMs)
      ? Math.max(0, endedMs - startedMs)
      : 0;

    // Empty sessions credit nothing. Otherwise credit real elapsed minutes
    // (fractional) — never a 1-minute floor that farmed the daily goal in ~51s.
    const minutes =
      this.session.attempts.length === 0 ? 0 : elapsedMs / 60_000;

    const completed = deepFreeze(cloneSession(this.session));
    const event: PracticeEvent = {
      type: "session_completed",
      sessionId: this.session.sessionId,
      at: endedAt,
      minutes,
    };
    const { songTargetId, attempts, planned } = this.session;

    // Clear before external callbacks so a throwing onEvent cannot leave the
    // session active or allow a duplicate completion on retry. Callers that
    // enqueue before mutating ledgers keep memory and disk aligned on failure.
    this.session = null;
    this.emit(event);
    if (songTargetId && attempts.length > 0) {
      this.emit({
        type: "song_progressed",
        songTargetId,
        delta: songProgressDelta(attempts, planned.length),
        at: endedAt,
      });
    }
    return completed;
  }

  private emit(event: PracticeEvent): void {
    const owned = deepFreeze(clonePracticeEvent(event));
    this.events.push(owned);
    // Hand subscribers a separate deep clone so they cannot mutate the log
    // or the live session through shared nested objects.
    this.onEvent?.(deepFreeze(clonePracticeEvent(owned)));
  }
}

function validateStartInput(input: {
  mode: PracticeMode;
  songTargetId?: string;
  minutes?: number;
}): void {
  if (input.songTargetId !== undefined && input.songTargetId.length === 0) {
    throw new Error("songTargetId must be non-empty when provided");
  }
  if (input.mode === "song_linked") {
    if (
      typeof input.songTargetId !== "string" ||
      input.songTargetId.length === 0
    ) {
      throw new Error(
        "song_linked sessions require a non-empty songTargetId",
      );
    }
  }
  if (input.minutes !== undefined) {
    if (!Number.isFinite(input.minutes) || input.minutes <= 0) {
      throw new Error("minutes must be a finite number greater than 0");
    }
  }
}

function gradeAttempt(
  expected: Parameters<typeof scoreAnswer>[0],
  input: Omit<Attempt, "at">,
): Attempt["result"] {
  if (!input.raw) {
    return input.result;
  }
  const scored = scoreAnswer(expected, input.raw);
  if (scored == null) {
    return input.result;
  }
  return scored;
}

function planDrillCount(
  minutes: number | undefined,
  defaultCount: number,
  drillsPerMinute: number,
  maxDrills: number,
): number {
  if (minutes == null) {
    return defaultCount;
  }
  return Math.min(
    maxDrills,
    Math.max(1, Math.round(minutes * drillsPerMinute)),
  );
}

function skillsFromCatalog(
  catalog: ContentCatalog,
  instrument: Instrument,
): SkillId[] {
  const ids = new Set<string>();
  for (const drill of catalog.listDrills()) {
    if (drill.instrument !== instrument) {
      continue;
    }
    for (const skillId of drill.skillIds) {
      ids.add(String(skillId));
    }
  }
  return [...ids].map(asSkillId);
}
