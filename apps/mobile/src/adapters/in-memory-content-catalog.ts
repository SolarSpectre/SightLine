import {
  MIN_SIGHT_READING_RATIO,
  cloneDrillSpec,
  type DrillSpec,
  type Instrument,
  type SkillId,
} from "../domain";
import type { ContentCatalog, Lesson, PickDrillsQuery } from "../ports";

export type ContentPack = {
  contentVersion: string;
  lessons: Lesson[];
  drills: DrillSpec[];
};

/**
 * Overlap bonus per matching focus skill.
 * Soft band + steep outside penalty let miss streaks ease the plan:
 * inside ±SOFT_BAND_ELO, skill overlap still matters; beyond that, distance wins.
 */
export const OVERLAP_SCORE_WEIGHT = 80;
/** Elo distance that is "near enough" before the steep penalty kicks in. */
export const SOFT_BAND_ELO = 120;
/** Multiplier applied to elo distance beyond {@link SOFT_BAND_ELO}. */
export const HARD_DISTANCE_FACTOR = 2.5;

/**
 * In-memory ContentCatalog backed by a static JSON content pack.
 * Every returned drill / lesson is a deep clone.
 */
export class InMemoryContentCatalog implements ContentCatalog {
  private readonly lessonsById: Map<string, Lesson>;
  private readonly drills: DrillSpec[];
  readonly contentVersion: string;

  constructor(pack: ContentPack) {
    this.contentVersion = pack.contentVersion;
    this.lessonsById = new Map(
      pack.lessons.map((l) => [
        l.id,
        {
          id: l.id,
          title: l.title,
          skillIds: [...l.skillIds],
          drillIds: [...l.drillIds],
        },
      ]),
    );
    this.drills = pack.drills.map(cloneDrillSpec);
  }

  getLesson(id: string): Lesson {
    const lesson = this.lessonsById.get(id);
    if (!lesson) {
      throw new Error(`Unknown lesson: ${id}`);
    }
    return {
      id: lesson.id,
      title: lesson.title,
      skillIds: [...lesson.skillIds],
      drillIds: [...lesson.drillIds],
    };
  }

  getDrill(id: string): DrillSpec | undefined {
    const found = this.drills.find((d) => d.drillId === id);
    return found ? cloneDrillSpec(found) : undefined;
  }

  listDrills(): DrillSpec[] {
    return this.drills.map(cloneDrillSpec);
  }

  pickDrills(query: PickDrillsQuery): DrillSpec[] {
    const count = Math.max(0, Math.floor(query.count));
    if (count === 0) {
      return [];
    }

    const plan = query.plan ?? inferPlan(query.skillFocus);
    const instrumentPool = this.drills.filter(
      (d) => d.instrument === query.instrument,
    );

    const kindPool =
      plan === "sight_reading"
        ? instrumentPool.filter((d) => d.kind === "sight_reading")
        : plan === "theory"
          ? instrumentPool.filter((d) => d.kind === "theory")
          : instrumentPool;

    const ranked = [...kindPool].sort(
      (a, b) =>
        scoreDrill(b, query) - scoreDrill(a, query) ||
        a.drillId.localeCompare(b.drillId),
    );

    if (plan !== "mixed") {
      return ranked.slice(0, count).map(cloneDrillSpec);
    }

    return pickMixedPlan(ranked, count).map(cloneDrillSpec);
  }
}

function inferPlan(
  skillFocus: readonly SkillId[],
): "mixed" | "sight_reading" | "theory" {
  if (skillFocus.length === 0) {
    return "mixed";
  }
  const allSight = skillFocus.every((id) => String(id).startsWith("sight."));
  const allTheory = skillFocus.every((id) => String(id).startsWith("theory."));
  if (allSight) {
    return "sight_reading";
  }
  if (allTheory) {
    return "theory";
  }
  return "mixed";
}

export function scoreDrill(drill: DrillSpec, query: PickDrillsQuery): number {
  const focusSet = new Set(query.skillFocus.map(String));
  const overlap = drill.skillIds.filter((id) =>
    focusSet.has(String(id)),
  ).length;
  const eloDistance = Math.abs(drill.targetElo - query.difficultyBand);
  const distancePenalty =
    eloDistance <= SOFT_BAND_ELO
      ? eloDistance
      : SOFT_BAND_ELO + (eloDistance - SOFT_BAND_ELO) * HARD_DISTANCE_FACTOR;
  return overlap * OVERLAP_SCORE_WEIGHT - distancePenalty;
}

/**
 * Greedy fill that prefers high-scoring drills while keeping
 * sight-reading share ≥ MIN_SIGHT_READING_RATIO in the final plan.
 * When the sight pool is too thin for `count`, shrink the plan so the
 * ratio still holds (e.g. 2 sight + 4 theory at count 6 → 2 sight + 1 theory).
 */
function pickMixedPlan(ranked: DrillSpec[], count: number): DrillSpec[] {
  const sight = ranked.filter((d) => d.kind === "sight_reading");
  if (sight.length === 0 || count <= 0) {
    return [];
  }

  let effectiveCount = count;
  while (
    effectiveCount > 0 &&
    Math.ceil(effectiveCount * MIN_SIGHT_READING_RATIO) > sight.length
  ) {
    effectiveCount -= 1;
  }
  if (effectiveCount === 0) {
    return [];
  }

  const minSight = Math.ceil(effectiveCount * MIN_SIGHT_READING_RATIO);
  const selected: DrillSpec[] = [];
  const selectedIds = new Set<string>();

  for (const drill of sight) {
    if (selected.length >= minSight) {
      break;
    }
    selected.push(drill);
    selectedIds.add(drill.drillId);
  }

  for (const drill of ranked) {
    if (selected.length >= effectiveCount) {
      break;
    }
    if (selectedIds.has(drill.drillId)) {
      continue;
    }
    selected.push(drill);
    selectedIds.add(drill.drillId);
  }

  // Drop trailing theory if we somehow undershot the floor.
  while (
    selected.length > 0 &&
    selected.filter((d) => d.kind === "sight_reading").length /
      selected.length <
      MIN_SIGHT_READING_RATIO
  ) {
    const dropAt = [...selected]
      .map((d, i) => ({ d, i }))
      .reverse()
      .find((x) => x.d.kind === "theory");
    if (!dropAt) {
      break;
    }
    selected.splice(dropAt.i, 1);
  }

  return selected;
}

// Re-export for older import sites that used ContentPackDrill.
export type ContentPackDrill = DrillSpec;
export type { Instrument };
