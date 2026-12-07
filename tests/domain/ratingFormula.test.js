import { describe, expect, it } from "vitest";
import {
  RATING_FORMULA_VERSION,
  RATING_WEIGHTS,
  combineRatingComponents,
  roundRating,
  scoreAttendanceComponent,
  scoreContestComponent,
  scoreProblemComponent,
} from "@/lib/domain/ratingFormula.js";

describe("rating formula v1-40-40-20", () => {
  it("exposes locked version and weights", () => {
    expect(RATING_FORMULA_VERSION).toBe("v1-40-40-20");
    expect(RATING_WEIGHTS).toEqual({ problem: 0.4, contest: 0.4, attendance: 0.2 });
  });

  it("scores problem completion from 1 to 5", () => {
    expect(scoreProblemComponent({ solved: 0, total: 0 })).toBeNull();
    expect(scoreProblemComponent({ solved: 0, total: 10 })).toBe(1);
    expect(scoreProblemComponent({ solved: 5, total: 10 })).toBe(3);
    expect(scoreProblemComponent({ solved: 10, total: 10 })).toBe(5);
  });

  it("scores contest ranks across published contests", () => {
    expect(scoreContestComponent([])).toBeNull();
    expect(scoreContestComponent([{ rank: 1, participantCount: 1 }])).toBe(5);
    expect(scoreContestComponent([{ rank: 1, participantCount: 5 }])).toBe(5);
    expect(scoreContestComponent([{ rank: 5, participantCount: 5 }])).toBe(1);
    expect(
      scoreContestComponent([
        { rank: 1, participantCount: 2 },
        { rank: 2, participantCount: 2 },
      ]),
    ).toBe(3);
  });

  it("scores attendance rate from 1 to 5", () => {
    expect(scoreAttendanceComponent({ attended: 0, closedSessions: 0 })).toBeNull();
    expect(scoreAttendanceComponent({ attended: 0, closedSessions: 4 })).toBe(1);
    expect(scoreAttendanceComponent({ attended: 2, closedSessions: 4 })).toBe(3);
    expect(scoreAttendanceComponent({ attended: 4, closedSessions: 4 })).toBe(5);
  });

  it("rates a student from a single available component", () => {
    const onlyProblems = combineRatingComponents({ problem: 3, contest: null, attendance: null });
    expect(onlyProblems.value).toBe(3);
    expect(onlyProblems.usedWeights).toEqual({ problem: 1 });

    const onlyAttendance = combineRatingComponents({ problem: null, contest: null, attendance: 4 });
    expect(onlyAttendance.value).toBe(4);
  });

  it("renormalizes weights when some components are missing", () => {
    // problem 0.4 + attendance 0.2 → 2/3 and 1/3
    const mixed = combineRatingComponents({ problem: 5, contest: null, attendance: 2 });
    expect(mixed.value).toBe(roundRating((5 * 2) / 3 + (2 * 1) / 3));
    expect(mixed.usedWeights.problem).toBe(roundRating(2 / 3));
    expect(mixed.usedWeights.attendance).toBe(roundRating(1 / 3));
  });

  it("returns null when no components exist", () => {
    expect(combineRatingComponents({}).value).toBeNull();
  });

  it("applies full 40/40/20 blend when all components exist", () => {
    const all = combineRatingComponents({ problem: 5, contest: 3, attendance: 1 });
    expect(all.value).toBe(roundRating(5 * 0.4 + 3 * 0.4 + 1 * 0.2));
  });
});
