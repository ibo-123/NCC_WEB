import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ACTIVITY_TYPES, recordActivity } from "@/lib/db/activity.js";
import { campusDay } from "@/lib/config/time.js";
import { hashPassword } from "@/lib/auth/password.js";
import {
  createProblem,
  createTopic,
  publishProblem,
  syncCodeforcesSolves,
} from "@/lib/services/progress.js";
import { getStreak } from "@/lib/services/streak.js";
import { createTeam } from "@/lib/services/teams.js";
import { ProblemVerification } from "@/models/ProblemVerification.js";
import { Team } from "@/models/Team.js";
import { User } from "@/models/User.js";
import { startTestMongo } from "../helpers/mongoTestEnv.js";

let mongo;

beforeAll(async () => {
  mongo = await startTestMongo();
}, 120000);

afterAll(async () => {
  await mongo?.stop();
});

beforeEach(async () => {
  await mongo.clear();
});

describe("Codeforces streak wiring", () => {
  it("syncs sheet matches and recent free CF ACs for streak", async () => {
    const now = new Date("2026-11-20T12:00:00Z");
    const admin = await User.create({
      name: "Admin",
      email: "admin@ncc.edu",
      passwordHash: await hashPassword("adminpass123"),
      role: "admin",
      status: "active",
      division: "div1",
    });
    const student = await User.create({
      name: "Solver",
      email: "solver@ncc.edu",
      passwordHash: await hashPassword("studentpass123"),
      role: "student",
      status: "active",
      division: "div1",
      handles: { codeforces: "solver_cf" },
    });

    const adminCtx = { actor: { id: String(admin._id), role: "admin", division: null }, now };
    const studentCtx = { actor: { id: String(student._id), role: "student", division: "div1" }, now };

    const topic = await createTopic(adminCtx, { name: "Graphs", slug: "graphs", order: 1 , division: "div1"});
    const sheetProb = await createProblem(adminCtx, {
      title: "Road Construction",
      topicId: topic.id,
      platform: "codeforces",
      url: "https://codeforces.com/problemset/problem/1000/B",
      value: 1400,
      externalRef: { contestId: "1000", index: "B" },
    });
    await publishProblem(adminCtx, sheetProb.id);

    const sheetSolvedAt = Math.floor(new Date("2026-11-18T12:00:00Z").getTime() / 1000);
    const freeSolvedAt = Math.floor(new Date("2026-11-19T12:00:00Z").getTime() / 1000);
    const sync = await syncCodeforcesSolves(studentCtx, {
      force: true,
      fetchUserSubmissionsImpl: async () => [
        { verdict: "OK", contestId: 1000, index: "B", creationTimeSeconds: sheetSolvedAt },
        { verdict: "OK", contestId: 2000, index: "A", creationTimeSeconds: freeSolvedAt },
        { verdict: "WRONG_ANSWER", contestId: 2000, index: "B", creationTimeSeconds: freeSolvedAt + 100 },
      ],
    });

    expect(sync.synced).toBe(true);
    expect(sync.sheetSolved).toBe(1);
    expect(sync.freeSolves).toBe(1);
    expect(sync.handle).toBe("solver_cf");

    const verif = await ProblemVerification.findOne({
      userId: student._id,
      problemId: sheetProb.id,
    }).lean();
    expect(verif?.status).toBe("solved");
  });

  it("counts CF/progress solves and lecture attendance toward the current streak", async () => {
    const now = new Date("2026-11-20T15:00:00Z");
    const student = await User.create({
      name: "Streaky",
      email: "streaky@ncc.edu",
      passwordHash: await hashPassword("studentpass123"),
      role: "student",
      status: "active",
      division: "div1",
      handles: { codeforces: "streaky_cf" },
    });
    const studentCtx = { actor: { id: String(student._id), role: "student", division: "div1" }, now };

    const today = campusDay(now);
    const yesterday = campusDay(new Date(now.getTime() - 86400000));

    await recordActivity({
      userId: student._id,
      type: ACTIVITY_TYPES.PROBLEM_SOLVED,
      refId: student._id,
      occurredAt: new Date(`${yesterday}T10:00:00Z`),
    });
    await recordActivity({
      userId: student._id,
      type: ACTIVITY_TYPES.ATTENDANCE,
      refId: student._id,
      occurredAt: new Date(`${today}T09:00:00Z`),
    });

    const streak = await getStreak(studentCtx, {
      syncCodeforcesSolvesImpl: async () => ({ synced: false, reason: "skipped" }),
    });

    expect(streak.enabled).toBe(true);
    expect(streak.individual.current).toBe(2);
    expect(streak.individual.activeDays).toBe(2);
    expect(streak.qualifyingTypes).toEqual(["problem_solved", "attendance"]);
  });

  it("persists live team streak onto the Team cache", async () => {
    const now = new Date("2026-11-20T15:00:00Z");
    const student = await User.create({
      name: "Captain",
      email: "captain@ncc.edu",
      passwordHash: await hashPassword("studentpass123"),
      role: "student",
      status: "active",
      division: "div1",
    });
    const studentCtx = { actor: { id: String(student._id), role: "student", division: "div1" }, now };
    const team = await createTeam(studentCtx, { name: "Firebirds" });

    await recordActivity({
      userId: student._id,
      type: ACTIVITY_TYPES.PROBLEM_SOLVED,
      refId: student._id,
      occurredAt: now,
    });

    const streak = await getStreak(studentCtx, {
      syncCodeforcesSolvesImpl: async () => ({ synced: false, reason: "skipped" }),
    });
    expect(streak.team?.current).toBe(1);

    const teamDoc = await Team.findById(team.id).lean();
    expect(teamDoc.streakCurrent).toBe(1);
    expect(teamDoc.streakLongest).toBe(1);
  });
});
