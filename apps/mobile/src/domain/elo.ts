import type { Attempt, SkillEstimate } from "./types";
import { asISODateTime, type SkillId } from "./ids";

/** Neutral starting elo for a never-seen skill. */
export const DEFAULT_ELO = 1000;

/** K-factor for MVP adaptive updates (coarse bands). */
export const ELO_K = 32;

/**
 * Result → score mapping for elo.
 * Partial counts as a miss so overlapping-but-wrong answers cannot raise elo
 * against harder drills (review-2 finding 1).
 */
export function resultScore(result: Attempt["result"]): number {
  switch (result) {
    case "hit":
      return 1;
    case "partial":
    case "miss":
      return 0;
  }
}

/**
 * Expected win probability against a drill at `opponentElo`.
 * Standard logistic elo curve.
 */
export function expectedScore(playerElo: number, opponentElo: number): number {
  return 1 / (1 + 10 ** ((opponentElo - playerElo) / 400));
}

/**
 * Apply one attempt outcome to a skill estimate.
 * Pure: returns a new estimate; does not mutate.
 */
export function updateElo(
  estimate: SkillEstimate,
  result: Attempt["result"],
  options: { opponentElo?: number; at?: string; k?: number } = {},
): SkillEstimate {
  const opponentElo = options.opponentElo ?? estimate.elo;
  const k = options.k ?? ELO_K;
  const actual = resultScore(result);
  const expected = expectedScore(estimate.elo, opponentElo);
  const nextElo = Math.round(estimate.elo + k * (actual - expected));

  return {
    skillId: estimate.skillId,
    elo: nextElo,
    samples: estimate.samples + 1,
    updatedAt: asISODateTime(options.at ?? new Date().toISOString()),
  };
}

export function emptyEstimate(
  skillId: SkillId,
  at: string = new Date().toISOString(),
): SkillEstimate {
  return {
    skillId,
    elo: DEFAULT_ELO,
    samples: 0,
    updatedAt: asISODateTime(at),
  };
}

/**
 * Apply attempts to a map of estimates keyed by skill id.
 * Each attempt updates every skill listed on the attempt's drill via `skillIdsByDrill`.
 * Prefer per-drill `opponentEloByDrill` (usually the drill's `targetElo`).
 */
export function applyAttemptsToEstimates(
  estimates: readonly SkillEstimate[],
  attempts: readonly Attempt[],
  skillIdsByDrill: ReadonlyMap<string, readonly SkillId[]>,
  options: {
    opponentEloByDrill?: ReadonlyMap<string, number>;
    opponentElo?: number;
    k?: number;
  } = {},
): SkillEstimate[] {
  const byId = new Map<string, SkillEstimate>(
    estimates.map((e) => [e.skillId, e]),
  );

  for (const attempt of attempts) {
    const skillIds = skillIdsByDrill.get(attempt.drillId) ?? [];
    for (const skillId of skillIds) {
      const current = byId.get(skillId) ?? emptyEstimate(skillId, attempt.at);
      const opponentElo =
        options.opponentEloByDrill?.get(attempt.drillId) ??
        options.opponentElo ??
        current.elo;
      byId.set(
        skillId,
        updateElo(current, attempt.result, {
          opponentElo,
          at: attempt.at,
          k: options.k,
        }),
      );
    }
  }

  return [...byId.values()];
}
