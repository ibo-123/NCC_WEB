import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/auth/password.js";
import { createContest, listContests } from "@/lib/services/contests.js";
import { createTopic, getMyProgress, listTopicProblems } from "@/lib/services/progress.js";
import { createTeam, joinTeam } from "@/lib/services/teams.js";
import { setUserDivision } from "@/lib/services/users.js";
import { Contest } from "@/models/Contest.js";
import { Team } from "@/models/Team.js";
import { TeamMembership } from "@/models/TeamMembership.js";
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

describe("Division isolation", () => {
  it("keeps contests and progress catalogs separated by division", async () => {
    const now = new Date("2026-11-20T12:00:00Z");
    const admin = await User.create({
      name: "Admin",
      email: "admin@ncc.edu",
      passwordHash: await hashPassword("adminpass123"),
      role: "admin",
      status: "active",
    });
    const d1 = await User.create({
      name: "Div One",
      email: "d1@ncc.edu",
      passwordHash: await hashPassword("studentpass123"),
      role: "student",
      status: "active",
      division: "div1",
    });
    const d2 = await User.create({
      name: "Div Two",
      email: "d2@ncc.edu",
      passwordHash: await hashPassword("studentpass123"),
      role: "student",
      status: "active",
      division: "div2",
    });

    const adminCtx = { actor: { id: String(admin._id), role: "admin", division: null }, now, correlationId: "div" };
    await createTopic(adminCtx, { name: "Graphs D1", slug: "graphs", order: 1, division: "div1" });
    await createTopic(adminCtx, { name: "Graphs D2", slug: "graphs", order: 1, division: "div2" });
    await createContest(adminCtx, {
      title: "Div1 Cup",
      mode: "individual",
      division: "div1",
      platformContestId: "111",
      url: "https://codeforces.com/contest/111",
      startsAt: "2026-11-21T10:00:00Z",
      durationMinutes: 120,
    });
    const c2 = await createContest(adminCtx, {
      title: "Div2 Cup",
      mode: "individual",
      division: "div2",
      platformContestId: "222",
      url: "https://codeforces.com/contest/222",
      startsAt: "2026-11-21T10:00:00Z",
      durationMinutes: 120,
    });
    await Contest.updateOne({ _id: c2.id }, { $set: { publication: "published" } });
    await Contest.updateMany({}, { $set: { publication: "published" } });

    const d1Ctx = { actor: { id: String(d1._id), role: "student", division: "div1" }, now };
    const d2Ctx = { actor: { id: String(d2._id), role: "student", division: "div2" }, now };

    const d1Contests = await listContests(d1Ctx, { page: 1, limit: 20 });
    const d2Contests = await listContests(d2Ctx, { page: 1, limit: 20 });
    expect(d1Contests.items.map((c) => c.title)).toEqual(["Div1 Cup"]);
    expect(d2Contests.items.map((c) => c.title)).toEqual(["Div2 Cup"]);

    const d1Progress = await getMyProgress(d1Ctx);
    const d2Progress = await getMyProgress(d2Ctx);
    expect(d1Progress.topics.map((t) => t.name)).toEqual(["Graphs D1"]);
    expect(d2Progress.topics.map((t) => t.name)).toEqual(["Graphs D2"]);
  });

  it("blocks cross-division team joins and leaves team on division change", async () => {
    const now = new Date("2026-11-20T12:00:00Z");
    const admin = await User.create({
      name: "Admin",
      email: "admin2@ncc.edu",
      passwordHash: await hashPassword("adminpass123"),
      role: "admin",
      status: "active",
    });
    const captain = await User.create({
      name: "Captain",
      email: "cap@ncc.edu",
      passwordHash: await hashPassword("studentpass123"),
      role: "student",
      status: "active",
      division: "div1",
    });
    const other = await User.create({
      name: "Other",
      email: "other@ncc.edu",
      passwordHash: await hashPassword("studentpass123"),
      role: "student",
      status: "active",
      division: "div2",
    });
    const member = await User.create({
      name: "Member",
      email: "mem@ncc.edu",
      passwordHash: await hashPassword("studentpass123"),
      role: "student",
      status: "active",
      division: "div1",
    });

    const team = await createTeam(
      { actor: { id: String(captain._id), role: "student", division: "div1" }, now },
      { name: "Hawks" },
    );
    expect(team.division).toBe("div1");

    await expect(
      joinTeam(
        { actor: { id: String(other._id), role: "student", division: "div2" }, now },
        { inviteCode: team.inviteCode },
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });

    await joinTeam(
      { actor: { id: String(member._id), role: "student", division: "div1" }, now },
      { inviteCode: team.inviteCode },
    );

    await setUserDivision(
      { actor: { id: String(admin._id), role: "admin" }, now, correlationId: "div-change" },
      String(member._id),
      "div2",
    );

    const membership = await TeamMembership.findOne({ userId: member._id }).lean();
    expect(membership.status).toBe("left");
    const refreshed = await User.findById(member._id).lean();
    expect(refreshed.division).toBe("div2");
    const teamDoc = await Team.findById(team.id).lean();
    expect(teamDoc.status).toBe("active");
  });

  it("refuses listing topic problems from another division", async () => {
    const now = new Date("2026-11-20T12:00:00Z");
    const admin = await User.create({
      name: "Admin",
      email: "admin3@ncc.edu",
      passwordHash: await hashPassword("adminpass123"),
      role: "admin",
      status: "active",
    });
    const student = await User.create({
      name: "Student",
      email: "stu@ncc.edu",
      passwordHash: await hashPassword("studentpass123"),
      role: "student",
      status: "active",
      division: "div1",
    });
    const adminCtx = { actor: { id: String(admin._id), role: "admin", division: null }, now, correlationId: "t" };
    const topic = await createTopic(adminCtx, {
      name: "Only Div2",
      slug: "only-div2",
      order: 1,
      division: "div2",
    });

    await expect(
      listTopicProblems(
        { actor: { id: String(student._id), role: "student", division: "div1" }, now },
        topic.id,
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  });
});
