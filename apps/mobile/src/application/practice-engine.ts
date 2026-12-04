import {
  DEFAULT_ELO,
  asSessionId,
  asSkillId,
  averageElo,
  nowISO,
  selectSkillFocus,
  type Attempt,
  type DrillSpec,
  type Instrument,
  type PracticeEvent,
  type PracticeMode,
  type PracticeSession,
  type SkillId,
} from "../domain";
import type { InMemoryContentCatalog } from "../adapters/in-memory-content-catalog";
import type { InMemoryLearnerProfile } from "../adapters/in-memory-learner-profile";
import type { ContentCatalog, PracticeEngine } from "../ports";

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

type LearnerWithDrills = InMemoryLearnerProfile;
type CatalogWithPlan = ContentCatalog &
  Pick<InMemoryContentCatalog, "pickDrillsDetailed" | "listDrills">;

/**
 * In-memory PracticeEngine — sole owner of the active session.
 * Supports sight_reading and theory modes with adaptive difficulty banding.
 * song_linked is accepted (stores songTargetId) but uses sight_reading focus until
 * SongTargetStore lands.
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
    private readonly learner: LearnerWithDrills,
    private readonly catalog: CatalogWithPlan,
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
    return this.session ? cloneSession(this.session) : null;
  }

  /** Events emitted this process lifetime (test / future SyncStore outbox). */
  drainedEvents(): readonly PracticeEvent[] {
    return [...this.events];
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

    this.learner.setInstrument(input.instrument);
    const snapshot = this.learner.get();

    const focusMode: PracticeMode =
      input.mode === "song_linked" ? "sight_reading" : input.mode;
    const skillFocus = selectSkillFocus(
      snapshot,
      focusMode,
      4,
      this.knownSkills ?? skillsFromCatalog(this.catalog),
    );
    const difficultyBand = averageElo(snapshot, skillFocus) || DEFAULT_ELO;
    const count = planDrillCount(
      input.minutes,
      this.defaultDrillCount,
      this.drillsPerMinute,
      this.maxDrills,
    );

    const plan =
      input.mode === "theory"
        ? "theory"
        : input.mode === "sight_reading" || input.mode === "song_linked"
          ? "sight_reading"
          : "mixed";

    const planned = this.catalog.pickDrillsDetailed({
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
      planned,
      index: 0,
      attempts: [],
    };

    this.emit({
      type: "session_started",
      sessionId,
      at: startedAt,
      songTargetId: input.songTargetId,
    });

    return cloneSession(this.session);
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

    const attempt: Attempt = {
      ...result,
      at: nowISO(this.now()),
    };

    this.session = {
      ...this.session,
      attempts: [...this.session.attempts, attempt],
      index: Math.min(
        this.session.index + 1,
        this.session.planned.length,
      ),
    };

    this.learner.applyAttempts([attempt]);
    this.emit({
      type: "attempt_recorded",
      sessionId: this.session.sessionId,
      attempt,
    });

    return cloneSession(this.session);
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
    // At least 1 minute once any attempt exists; otherwise ceil elapsed wall time.
    const minutes = Math.max(
      this.session.attempts.length > 0 ? 1 : 0,
      Math.ceil(elapsedMs / 60_000),
    ) || 1;

    const completed = cloneSession(this.session);
    this.emit({
      type: "session_completed",
      sessionId: this.session.sessionId,
      at: endedAt,
      minutes,
    });
    this.session = null;
    return completed;
  }

  private emit(event: PracticeEvent): void {
    this.events.push(event);
    this.onEvent?.(event);
  }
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

function skillsFromCatalog(catalog: CatalogWithPlan): SkillId[] {
  const ids = new Set<string>();
  for (const drill of catalog.listDrills()) {
    for (const skillId of drill.skillIds) {
      ids.add(String(skillId));
    }
  }
  return [...ids].map(asSkillId);
}

function cloneSession(session: PracticeSession): PracticeSession {
  return {
    ...session,
    planned: session.planned.map(cloneDrillSpec),
    attempts: session.attempts.map((a) => ({ ...a })),
  };
}

function cloneDrillSpec(drill: DrillSpec): DrillSpec {
  return {
    ...drill,
    skillIds: [...drill.skillIds],
    notation: {
      ...drill.notation,
      timeSignature: { ...drill.notation.timeSignature },
      events: drill.notation.events.map((e) => ({ ...e })),
    },
    expected: { ...drill.expected },
  };
}
