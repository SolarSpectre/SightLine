import { asSkillId, type SkillId } from "./ids";
import type { LearnerSnapshot, PracticeMode, SkillEstimate } from "./types";
import { DEFAULT_ELO, emptyEstimate } from "./elo";

/** Sight-reading skill ids used by the MVP content pack. */
export const SIGHT_SKILLS = {
  trebleSteps: asSkillId("sight.pitch.treble.steps"),
  trebleSkips: asSkillId("sight.pitch.treble.skips"),
  trebleLeaps: asSkillId("sight.pitch.treble.leaps"),
  rhythmQuarters: asSkillId("sight.rhythm.quarters"),
  rhythmEighths: asSkillId("sight.rhythm.eighths"),
  pianoRange: asSkillId("sight.pitch.treble.piano.range"),
  voiceRange: asSkillId("sight.pitch.treble.voice.range"),
} as const;

/** Theory skill ids used by the MVP content pack. */
export const THEORY_SKILLS = {
  intervalM2: asSkillId("theory.intervals.M2"),
  intervalM3: asSkillId("theory.intervals.M3"),
  intervalm3: asSkillId("theory.intervals.m3"),
  intervalP4: asSkillId("theory.intervals.P4"),
  intervalP5: asSkillId("theory.intervals.P5"),
  intervalP8: asSkillId("theory.intervals.P8"),
  noteNames: asSkillId("theory.note.names.treble"),
  rhythmValues: asSkillId("theory.rhythm.values"),
} as const;

export const ALL_KNOWN_SKILLS: readonly SkillId[] = [
  ...Object.values(SIGHT_SKILLS),
  ...Object.values(THEORY_SKILLS),
];

export function isSightSkill(skillId: SkillId | string): boolean {
  return String(skillId).startsWith("sight.");
}

export function isTheorySkill(skillId: SkillId | string): boolean {
  return String(skillId).startsWith("theory.");
}

/** True when a drill is sight-reading oriented (≥1 sight skill, no theory-only). */
export function isSightDrill(skillIds: readonly SkillId[]): boolean {
  return skillIds.some(isSightSkill) && !skillIds.some(isTheorySkill);
}

export function isTheoryDrill(skillIds: readonly SkillId[]): boolean {
  return skillIds.some(isTheorySkill) && !skillIds.some(isSightSkill);
}

/**
 * Minimum sight-reading share in a default mixed practice plan.
 * Architecture: ≥60% sight-reading drills in the default mixed plan.
 */
export const MIN_SIGHT_READING_RATIO = 0.6;

export function estimateFor(
  snapshot: LearnerSnapshot,
  skillId: SkillId,
): SkillEstimate {
  return (
    snapshot.estimates.find((e) => e.skillId === skillId) ??
    emptyEstimate(skillId)
  );
}

/** Average elo across focus skills (missing → DEFAULT_ELO). */
export function averageElo(
  snapshot: LearnerSnapshot,
  skillFocus: readonly SkillId[],
): number {
  if (skillFocus.length === 0) {
    return DEFAULT_ELO;
  }
  const total = skillFocus.reduce(
    (sum, id) => sum + estimateFor(snapshot, id).elo,
    0,
  );
  return Math.round(total / skillFocus.length);
}

/**
 * Pick weak skills for the active mode (lowest elo, then fewest samples).
 * Seeds missing skills at DEFAULT_ELO so new learners still get a focus set.
 * For song_linked / mixed defaults, keeps a sight-reading spine (≥60% of slots).
 */
export function selectSkillFocus(
  snapshot: LearnerSnapshot,
  mode: PracticeMode,
  limit = 4,
  knownSkills: readonly SkillId[] = ALL_KNOWN_SKILLS,
): SkillId[] {
  const prefix =
    mode === "theory" ? "theory." : mode === "sight_reading" ? "sight." : null;

  const pool = knownSkills.filter((id) => {
    if (prefix) {
      return String(id).startsWith(prefix);
    }
    return isSightSkill(id) || isTheorySkill(id);
  });

  const ranked = rankWeakest(snapshot, pool);

  if (prefix !== null || limit <= 0) {
    return ranked.slice(0, limit).map((e) => e.skillId);
  }

  // song_linked / mixed: sight skills form the plan spine.
  // Shrink the focus set when the sight pool is too thin to hit ≥60%.
  const sightRanked = rankWeakest(
    snapshot,
    pool.filter((id) => isSightSkill(id)),
  );
  let effectiveLimit = limit;
  while (
    effectiveLimit > 0 &&
    Math.ceil(effectiveLimit * MIN_SIGHT_READING_RATIO) > sightRanked.length
  ) {
    effectiveLimit -= 1;
  }
  if (effectiveLimit === 0) {
    return ranked.slice(0, limit).map((e) => e.skillId);
  }

  const minSight = Math.ceil(effectiveLimit * MIN_SIGHT_READING_RATIO);
  const selected: SkillId[] = [];
  const selectedIds = new Set<string>();

  for (const estimate of sightRanked) {
    if (selected.length >= minSight) {
      break;
    }
    selected.push(estimate.skillId);
    selectedIds.add(String(estimate.skillId));
  }

  for (const estimate of ranked) {
    if (selected.length >= effectiveLimit) {
      break;
    }
    if (selectedIds.has(String(estimate.skillId))) {
      continue;
    }
    selected.push(estimate.skillId);
    selectedIds.add(String(estimate.skillId));
  }

  return selected;
}

function rankWeakest(
  snapshot: LearnerSnapshot,
  skillIds: readonly SkillId[],
): SkillEstimate[] {
  return skillIds
    .map((skillId) => estimateFor(snapshot, skillId))
    .sort((a, b) => {
      if (a.elo !== b.elo) {
        return a.elo - b.elo;
      }
      return a.samples - b.samples;
    });
}
