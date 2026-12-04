import {
  MIN_SIGHT_READING_RATIO,
  type DrillSpec,
  type Instrument,
  type SkillId,
} from "../domain";
import type { ContentCatalog, Lesson } from "../ports";

export type ContentPackDrill = DrillSpec & {
  /** Target difficulty used for adaptive banding (elo scale). */
  targetElo: number;
  kind: "sight_reading" | "theory";
};

export type ContentPack = {
  contentVersion: string;
  lessons: Lesson[];
  drills: ContentPackDrill[];
};

export type PickDrillsQuery = {
  instrument: Instrument;
  skillFocus: SkillId[];
  count: number;
  difficultyBand: number;
  /**
   * When "mixed" (default), enforce ≥60% sight-reading.
   * When "sight_reading" / "theory", restrict to that kind.
   */
  plan?: "mixed" | "sight_reading" | "theory";
};

/**
 * In-memory ContentCatalog backed by a static JSON content pack.
 */
export class InMemoryContentCatalog implements ContentCatalog {
  private readonly lessonsById: Map<string, Lesson>;
  private readonly drills: ContentPackDrill[];
  readonly contentVersion: string;

  constructor(pack: ContentPack) {
    this.contentVersion = pack.contentVersion;
    this.lessonsById = new Map(pack.lessons.map((l) => [l.id, l]));
    this.drills = pack.drills.map((d) => ({
      ...d,
      skillIds: [...d.skillIds],
      notation: {
        ...d.notation,
        events: d.notation.events.map((e) => ({ ...e })),
      },
      expected: { ...d.expected },
    }));
  }

  getLesson(id: string): Lesson {
    const lesson = this.lessonsById.get(id);
    if (!lesson) {
      throw new Error(`Unknown lesson: ${id}`);
    }
    return {
      ...lesson,
      skillIds: [...lesson.skillIds],
      drillIds: [...lesson.drillIds],
    };
  }

  getDrill(id: string): ContentPackDrill | undefined {
    const found = this.drills.find((d) => d.drillId === id);
    return found ? cloneDrill(found) : undefined;
  }

  listDrills(): ContentPackDrill[] {
    return this.drills.map(cloneDrill);
  }

  pickDrills(query: {
    instrument: Instrument;
    skillFocus: SkillId[];
    count: number;
    difficultyBand: number;
  }): DrillSpec[] {
    return this.pickDrillsDetailed(query);
  }

  /**
   * Adaptive picker with explicit plan mode.
   * Default mixed plans keep ≥ {@link MIN_SIGHT_READING_RATIO} sight-reading drills.
   */
  pickDrillsDetailed(query: PickDrillsQuery): DrillSpec[] {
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
      return ranked.slice(0, count).map(cloneDrill);
    }

    return pickMixedPlan(ranked, count).map(cloneDrill);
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

function scoreDrill(
  drill: ContentPackDrill,
  query: PickDrillsQuery,
): number {
  const focusSet = new Set(query.skillFocus.map(String));
  const overlap = drill.skillIds.filter((id) => focusSet.has(String(id))).length;
  const eloDistance = Math.abs(drill.targetElo - query.difficultyBand);
  // Prefer skill overlap, then proximity to difficulty band.
  return overlap * 1000 - eloDistance;
}

/**
 * Greedy fill that prefers high-scoring drills while keeping
 * sight-reading share ≥ MIN_SIGHT_READING_RATIO in the final plan.
 */
function pickMixedPlan(
  ranked: ContentPackDrill[],
  count: number,
): ContentPackDrill[] {
  const minSight = Math.ceil(count * MIN_SIGHT_READING_RATIO);
  const selected: ContentPackDrill[] = [];
  const selectedIds = new Set<string>();

  const sight = ranked.filter((d) => d.kind === "sight_reading");

  // Reserve sight slots first from best-scoring sight drills.
  for (const drill of sight) {
    if (selected.length >= minSight) {
      break;
    }
    selected.push(drill);
    selectedIds.add(drill.drillId);
  }

  // Fill remaining from overall ranking (sight or theory), skipping duplicates.
  for (const drill of ranked) {
    if (selected.length >= count) {
      break;
    }
    if (selectedIds.has(drill.drillId)) {
      continue;
    }
    selected.push(drill);
    selectedIds.add(drill.drillId);
  }

  // If we somehow undershot sight ratio (tiny packs), top up / replace with sight.
  let sightCount = selected.filter((d) => d.kind === "sight_reading").length;
  if (sightCount < minSight) {
    for (const drill of sight) {
      if (sightCount >= minSight) {
        break;
      }
      if (selectedIds.has(drill.drillId)) {
        continue;
      }
      if (selected.length >= count) {
        const replaceAt = [...selected]
          .map((d, i) => ({ d, i }))
          .reverse()
          .find((x) => x.d.kind === "theory");
        if (!replaceAt) {
          break;
        }
        selectedIds.delete(replaceAt.d.drillId);
        selected[replaceAt.i] = drill;
        selectedIds.add(drill.drillId);
        sightCount += 1;
      } else {
        selected.push(drill);
        selectedIds.add(drill.drillId);
        sightCount += 1;
      }
    }
  }

  return selected.slice(0, count);
}

function cloneDrill(drill: ContentPackDrill): ContentPackDrill {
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
