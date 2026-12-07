/**
 * Campus rating formula v1 (B1).
 *
 * Weights: Problems 40% + Contests 40% + Attendance 20%.
 * Each available component is scored on 1.00–5.00; null components are dropped
 * and remaining weights are renormalized so a single component is enough to rate.
 *
 * formulaVersion: "v1-40-40-20"
 */

export const RATING_FORMULA_VERSION = "v1-40-40-20";

export const RATING_WEIGHTS = Object.freeze({
  problem: 0.4,
  contest: 0.4,
  attendance: 0.2,
});

function clampScore(value) {
  if (!Number.isFinite(value)) return null;
  return Math.min(5, Math.max(1, value));
}

export function roundRating(value) {
  if (!Number.isFinite(value)) return null;
  return Math.round(value * 100) / 100;
}

/** Sheet completion → 1–5, or null when there are no published problems. */
export function scoreProblemComponent({ solved = 0, total = 0 } = {}) {
  const t = Number(total);
  if (!Number.isFinite(t) || t <= 0) return null;
  const s = Math.max(0, Math.min(Number(solved) || 0, t));
  return roundRating(clampScore(1 + 4 * (s / t)));
}

/**
 * @param {Array<{ rank: number, participantCount: number }>} contestRanks
 * Average of per-contest rank scores. Empty → null.
 */
export function scoreContestComponent(contestRanks = []) {
  if (!Array.isArray(contestRanks) || contestRanks.length === 0) return null;
  let sum = 0;
  let count = 0;
  for (const row of contestRanks) {
    const n = Number(row?.participantCount);
    const rank = Number(row?.rank);
    if (!Number.isFinite(n) || n <= 0 || !Number.isFinite(rank) || rank < 1) continue;
    const denom = Math.max(n - 1, 1);
    sum += clampScore(1 + 4 * (1 - (rank - 1) / denom));
    count += 1;
  }
  if (!count) return null;
  return roundRating(sum / count);
}

/** Closed-session attendance rate → 1–5, or null when no closed sessions. */
export function scoreAttendanceComponent({ attended = 0, closedSessions = 0 } = {}) {
  const total = Number(closedSessions);
  if (!Number.isFinite(total) || total <= 0) return null;
  const a = Math.max(0, Math.min(Number(attended) || 0, total));
  return roundRating(clampScore(1 + 4 * (a / total)));
}

/**
 * Blend available components with renormalized v1 weights.
 * @returns {{ value: number|null, components: { problem: number|null, contest: number|null, attendance: number|null }, usedWeights: object }}
 */
export function combineRatingComponents({ problem = null, contest = null, attendance = null } = {}) {
  const components = {
    problem: problem == null ? null : roundRating(clampScore(Number(problem))),
    contest: contest == null ? null : roundRating(clampScore(Number(contest))),
    attendance: attendance == null ? null : roundRating(clampScore(Number(attendance))),
  };

  let weightSum = 0;
  let weighted = 0;
  const usedWeights = {};

  for (const key of ["problem", "contest", "attendance"]) {
    if (components[key] == null) continue;
    const w = RATING_WEIGHTS[key];
    weightSum += w;
    weighted += components[key] * w;
    usedWeights[key] = w;
  }

  if (weightSum <= 0) {
    return { value: null, components, usedWeights: {} };
  }

  for (const key of Object.keys(usedWeights)) {
    usedWeights[key] = roundRating(usedWeights[key] / weightSum);
  }

  return {
    value: roundRating(weighted / weightSum),
    components,
    usedWeights,
  };
}
