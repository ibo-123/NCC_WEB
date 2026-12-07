import crypto from "node:crypto";
import { AUDIT_ACTIONS, audit } from "@/lib/db/audit.js";
import { connectDb } from "@/lib/db/connect.js";
import { runInTransaction } from "@/lib/db/transactions.js";
import { isDivision } from "@/lib/domain/division.js";
import {
  RATING_FORMULA_VERSION,
  combineRatingComponents,
  scoreAttendanceComponent,
  scoreContestComponent,
  scoreProblemComponent,
} from "@/lib/domain/ratingFormula.js";
import { AppError } from "@/lib/http/errors.js";
import { paginated } from "@/lib/http/pagination.js";
import { AttendanceRecord } from "@/models/AttendanceRecord.js";
import { AttendanceSession } from "@/models/AttendanceSession.js";
import { Contest } from "@/models/Contest.js";
import { ContestResult } from "@/models/ContestResult.js";
import { Lecture } from "@/models/Lecture.js";
import { Problem } from "@/models/Problem.js";
import { ProblemVerification } from "@/models/ProblemVerification.js";
import { RatingHistory } from "@/models/RatingHistory.js";
import { User } from "@/models/User.js";

export function toRatingEntryDto(doc) {
  return {
    id: String(doc._id),
    value: doc.value,
    previous: doc.previous ?? null,
    change: doc.change ?? null,
    source: doc.source,
    components: doc.components
      ? {
          problem: doc.components.problem ?? null,
          contest: doc.components.contest ?? null,
          attendance: doc.components.attendance ?? null,
        }
      : null,
    computedAt: new Date(doc.computedAt).toISOString(),
    formulaVersion: doc.formulaVersion ?? null,
  };
}

export async function getMyRating(ctx) {
  await connectDb();
  const [user, latest] = await Promise.all([
    User.findById(ctx.actor.id).select("ratingCurrent").lean(),
    RatingHistory.findOne({ userId: ctx.actor.id }).sort({ computedAt: -1, _id: -1 }).lean(),
  ]);

  if (!latest) {
    return {
      value: user?.ratingCurrent ?? null,
      components: null,
      computedAt: null,
      formulaVersion: null,
    };
  }

  return {
    value: latest.value,
    components: latest.components ?? null,
    computedAt: new Date(latest.computedAt).toISOString(),
    formulaVersion: latest.formulaVersion ?? null,
  };
}

export async function listRatingHistory(ctx, { page = 1, limit = 20 } = {}) {
  await connectDb();
  const filter = { userId: ctx.actor.id };
  const skip = (page - 1) * limit;
  const [rows, total] = await Promise.all([
    RatingHistory.find(filter).sort({ computedAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    RatingHistory.countDocuments(filter),
  ]);
  return paginated(rows.map(toRatingEntryDto), total, { page, limit });
}

export async function listAdminRating(ctx, { page = 1, limit = 20, division } = {}) {
  await connectDb();
  const filter = { role: "student" };
  if (isDivision(division)) filter.division = division;
  const skip = (page - 1) * limit;
  const [students, total] = await Promise.all([
    User.find(filter).sort({ ratingCurrent: -1, name: 1 }).skip(skip).limit(limit).lean(),
    User.countDocuments(filter),
  ]);

  const studentIds = students.map((s) => s._id);
  const latestRows = studentIds.length
    ? await RatingHistory.aggregate([
        { $match: { userId: { $in: studentIds } } },
        { $sort: { computedAt: -1, _id: -1 } },
        {
          $group: {
            _id: "$userId",
            computedAt: { $first: "$computedAt" },
            change: { $first: "$change" },
            previous: { $first: "$previous" },
          },
        },
      ])
    : [];
  const latestByUser = new Map(
    latestRows.map((r) => [
      String(r._id),
      {
        computedAt: new Date(r.computedAt).toISOString(),
        change: r.change ?? null,
        previous: r.previous ?? null,
      },
    ]),
  );

  return paginated(
    students.map((s) => {
      const latest = latestByUser.get(String(s._id)) ?? null;
      return {
        userId: String(s._id),
        name: s.name,
        rating: s.ratingCurrent ?? null,
        computedAt: latest?.computedAt ?? null,
        change: latest?.change ?? null,
        previous: latest?.previous ?? null,
      };
    }),
    total,
    { page, limit },
  );
}

/**
 * Admin-triggered B1 v1 recalculation.
 * formulaVersion "v1-40-40-20": Problems 40% + Contests 40% + Attendance 20%,
 * renormalized across whichever components exist for the student.
 */
export async function recalculateRatings(ctx, { division } = {}) {
  if (division != null && !isDivision(division)) {
    throw new AppError("VALIDATION_ERROR", {
      fields: { division: "Division must be div1 or div2." },
    });
  }

  await connectDb();
  const now = ctx.now ?? new Date();
  const runId = crypto.randomUUID();

  const studentFilter = { role: "student", status: "active" };
  if (isDivision(division)) studentFilter.division = division;

  const students = await User.find(studentFilter).select("_id name division ratingCurrent").lean();
  if (!students.length) {
    return {
      runId,
      formulaVersion: RATING_FORMULA_VERSION,
      updated: 0,
      skippedUnrated: 0,
    };
  }

  const divisionsNeeded = [
    ...new Set(students.map((s) => s.division).filter((d) => isDivision(d))),
  ];

  const [problems, publishedContests, lectures] = await Promise.all([
    Problem.find({
      status: "published",
      deletedAt: null,
      ...(divisionsNeeded.length ? { division: { $in: divisionsNeeded } } : { division: "__none__" }),
    })
      .select("_id division")
      .lean(),
    Contest.find({
      publication: "published",
      resultsState: "published",
      deletedAt: null,
      ...(divisionsNeeded.length ? { division: { $in: divisionsNeeded } } : { division: "__none__" }),
    })
      .select("_id division")
      .lean(),
    Lecture.find({
      deletedAt: null,
      ...(divisionsNeeded.length ? { division: { $in: divisionsNeeded } } : { division: "__none__" }),
    })
      .select("_id division")
      .lean(),
  ]);

  const problemIds = problems.map((p) => p._id);
  const contestIds = publishedContests.map((c) => c._id);
  const lectureIds = lectures.map((l) => l._id);
  const studentIds = students.map((s) => s._id);

  const problemsByDivision = new Map();
  for (const p of problems) {
    const key = p.division;
    if (!problemsByDivision.has(key)) problemsByDivision.set(key, []);
    problemsByDivision.get(key).push(String(p._id));
  }

  const contestsByDivision = new Map();
  for (const c of publishedContests) {
    const key = c.division;
    if (!contestsByDivision.has(key)) contestsByDivision.set(key, []);
    contestsByDivision.get(key).push(String(c._id));
  }

  const lecturesByDivision = new Map();
  for (const l of lectures) {
    const key = l.division;
    if (!lecturesByDivision.has(key)) lecturesByDivision.set(key, []);
    lecturesByDivision.get(key).push(String(l._id));
  }

  const [verifications, contestResults, closedSessions, attendanceRecords] = await Promise.all([
    problemIds.length && studentIds.length
      ? ProblemVerification.find({
          userId: { $in: studentIds },
          problemId: { $in: problemIds },
          status: "solved",
        })
          .select("userId problemId")
          .lean()
      : [],
    contestIds.length && studentIds.length
      ? ContestResult.find({
          contestId: { $in: contestIds },
          userId: { $in: studentIds },
        })
          .select("contestId userId rank")
          .lean()
      : [],
    lectureIds.length
      ? AttendanceSession.find({
          lectureId: { $in: lectureIds },
          closedAt: { $ne: null },
        })
          .select("_id lectureId")
          .lean()
      : [],
    lectureIds.length && studentIds.length
      ? AttendanceRecord.find({
          userId: { $in: studentIds },
          lectureId: { $in: lectureIds },
        })
          .select("userId lectureId sessionId")
          .lean()
      : [],
  ]);

  const participantCountByContest = new Map();
  if (contestIds.length) {
    const counts = await ContestResult.aggregate([
      { $match: { contestId: { $in: contestIds } } },
      { $group: { _id: "$contestId", count: { $sum: 1 } } },
    ]);
    for (const row of counts) {
      participantCountByContest.set(String(row._id), row.count);
    }
  }

  const solvedByUser = new Map();
  for (const v of verifications) {
    const uid = String(v.userId);
    if (!solvedByUser.has(uid)) solvedByUser.set(uid, new Set());
    solvedByUser.get(uid).add(String(v.problemId));
  }

  const contestRowsByUser = new Map();
  for (const row of contestResults) {
    const uid = String(row.userId);
    if (!contestRowsByUser.has(uid)) contestRowsByUser.set(uid, []);
    contestRowsByUser.get(uid).push(row);
  }

  const closedSessionsByDivision = new Map();
  const lectureDivision = new Map(lectures.map((l) => [String(l._id), l.division]));
  for (const sess of closedSessions) {
    const div = lectureDivision.get(String(sess.lectureId));
    if (!isDivision(div)) continue;
    if (!closedSessionsByDivision.has(div)) closedSessionsByDivision.set(div, []);
    closedSessionsByDivision.get(div).push(sess);
  }

  const attendedSessionIdsByUser = new Map();
  for (const rec of attendanceRecords) {
    const uid = String(rec.userId);
    if (!attendedSessionIdsByUser.has(uid)) attendedSessionIdsByUser.set(uid, new Set());
    attendedSessionIdsByUser.get(uid).add(String(rec.sessionId));
  }

  const updates = [];
  let skippedUnrated = 0;

  for (const student of students) {
    if (!isDivision(student.division)) {
      skippedUnrated += 1;
      continue;
    }

    const uid = String(student._id);
    const divProblems = problemsByDivision.get(student.division) ?? [];
    const solvedSet = solvedByUser.get(uid) ?? new Set();
    const solvedInDivision = divProblems.filter((id) => solvedSet.has(id)).length;
    const problemScore = scoreProblemComponent({
      solved: solvedInDivision,
      total: divProblems.length,
    });

    const divContestIds = new Set(contestsByDivision.get(student.division) ?? []);
    const userContestRows = (contestRowsByUser.get(uid) ?? []).filter((r) =>
      divContestIds.has(String(r.contestId)),
    );
    const contestScore = scoreContestComponent(
      userContestRows.map((r) => ({
        rank: r.rank,
        participantCount: participantCountByContest.get(String(r.contestId)) ?? 1,
      })),
    );

    const divClosed = closedSessionsByDivision.get(student.division) ?? [];
    const attendedSet = attendedSessionIdsByUser.get(uid) ?? new Set();
    const attendedClosed = divClosed.filter((s) => attendedSet.has(String(s._id))).length;
    const attendanceScore = scoreAttendanceComponent({
      attended: attendedClosed,
      closedSessions: divClosed.length,
    });

    const combined = combineRatingComponents({
      problem: problemScore,
      contest: contestScore,
      attendance: attendanceScore,
    });

    if (combined.value == null) {
      skippedUnrated += 1;
      continue;
    }

    updates.push({
      userId: student._id,
      previous: student.ratingCurrent ?? null,
      value: combined.value,
      change:
        student.ratingCurrent == null ? null : combined.value - Number(student.ratingCurrent),
      components: combined.components,
    });
  }

  if (!updates.length) {
    await audit({
      actorId: ctx.actor.id,
      action: AUDIT_ACTIONS.RATING_RECALCULATE,
      entityType: "RatingRun",
      entityId: null,
      summary: `Rating recalculation ${runId}: 0 updated, ${skippedUnrated} unrated`,
      correlationId: ctx.correlationId,
      meta: {
        runId,
        formulaVersion: RATING_FORMULA_VERSION,
        updated: 0,
        skippedUnrated,
        division: division ?? null,
      },
    });
    return {
      runId,
      formulaVersion: RATING_FORMULA_VERSION,
      updated: 0,
      skippedUnrated,
    };
  }

  await runInTransaction(async (dbSession) => {
    for (const row of updates) {
      await RatingHistory.create(
        [
          {
            userId: row.userId,
            previous: row.previous,
            value: row.value,
            change: row.change,
            source: "manual",
            components: row.components,
            runId,
            computedAt: now,
            formulaVersion: RATING_FORMULA_VERSION,
          },
        ],
        { session: dbSession },
      );
      await User.updateOne(
        { _id: row.userId },
        { $set: { ratingCurrent: row.value } },
        { session: dbSession },
      );
    }

    await audit({
      actorId: ctx.actor.id,
      action: AUDIT_ACTIONS.RATING_RECALCULATE,
      entityType: "RatingRun",
      entityId: null,
      summary: `Rating recalculation ${runId}: ${updates.length} updated, ${skippedUnrated} unrated`,
      correlationId: ctx.correlationId,
      session: dbSession,
      meta: {
        runId,
        formulaVersion: RATING_FORMULA_VERSION,
        updated: updates.length,
        skippedUnrated,
        division: division ?? null,
      },
    });
  });

  return {
    runId,
    formulaVersion: RATING_FORMULA_VERSION,
    updated: updates.length,
    skippedUnrated,
  };
}
