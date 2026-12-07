import crypto from "node:crypto";
import mongoose from "mongoose";
import { ACTIVITY_TYPES, recordActivity } from "@/lib/db/activity.js";
import { AUDIT_ACTIONS, audit } from "@/lib/db/audit.js";
import { connectDb } from "@/lib/db/connect.js";
import { isDuplicateKeyError, runInTransaction } from "@/lib/db/transactions.js";
import { isDivision, studentDivisionFilter } from "@/lib/domain/division.js";
import { AppError } from "@/lib/http/errors.js";
import { paginated } from "@/lib/http/pagination.js";
import {
  fetchUserSubmissions,
  fetchUserSubmissionsPaginated,
} from "@/lib/integrations/codeforces.js";
import { RATE_LIMIT_SCOPES, consumeRateLimit } from "@/lib/security/rateLimit.js";
import { Problem } from "@/models/Problem.js";
import { ProblemVerification } from "@/models/ProblemVerification.js";
import { Topic } from "@/models/Topic.js";
import { User } from "@/models/User.js";

const CF_STREAK_LOOKBACK_DAYS = 126; // matches the 18-week streak heatmap

/** Deterministic ObjectId for non-sheet CF ACs (ActivityEvent.refId is ObjectId). */
export function codeforcesSolveRefId(contestId, index) {
  const key = `cf:${Number(contestId)}:${String(index ?? "")
    .trim()
    .toUpperCase()}`;
  const hex = crypto.createHash("sha256").update(key).digest("hex").slice(0, 24);
  return new mongoose.Types.ObjectId(hex);
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function slugify(str) {
  return (
    String(str)
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "topic"
  );
}

export function toTopicDto(doc) {
  return {
    id: String(doc._id),
    name: doc.name,
    slug: doc.slug,
    division: doc.division ?? null,
    order: doc.order ?? 0,
  };
}

export function toProblemProgressDto(problem, verification = null, { includeAdmin = false } = {}) {
  const dto = {
    id: String(problem._id),
    title: problem.title,
    topicId: String(problem.topicId),
    division: problem.division ?? null,
    platform: problem.platform,
    url: problem.url,
    value: problem.value ?? null,
    externalRef: problem.externalRef ?? {},
    status: verification ? verification.status : "unsolved",
    solvedAt: verification?.solvedAt ? new Date(verification.solvedAt).toISOString() : null,
    lastCheckedAt: verification?.lastCheckedAt
      ? new Date(verification.lastCheckedAt).toISOString()
      : null,
  };
  if (includeAdmin) {
    dto.status = problem.status;
  }
  return dto;
}

/**
 * Eligibility check for provisional solve verification (SERVICES.md §5, B8).
 */
export function isSolveEligible({ problem, submission }) {
  if (!problem || !submission) return false;
  if (submission.verdict !== "OK") return false;
  if (problem.platform !== "codeforces") return false;
  const targetContestId = Number(problem.externalRef?.contestId);
  const targetIndex = String(problem.externalRef?.index ?? "").trim().toUpperCase();
  if (!targetContestId || !targetIndex) return false;
  return (
    Number(submission.contestId) === targetContestId &&
    String(submission.index ?? "").trim().toUpperCase() === targetIndex
  );
}

// ---- Admin Topics ----
export async function listAdminTopics(ctx, { page = 1, limit = 50, division } = {}) {
  await connectDb();
  const filter = { deletedAt: null };
  if (isDivision(division)) filter.division = division;
  const skip = (page - 1) * limit;
  const [rows, total] = await Promise.all([
    Topic.find(filter).sort({ order: 1, name: 1 }).skip(skip).limit(limit).lean(),
    Topic.countDocuments(filter),
  ]);
  return paginated(rows.map(toTopicDto), total, { page, limit });
}

export async function getAdminTopic(ctx, id) {
  await connectDb();
  const doc = await Topic.findOne({ _id: id, deletedAt: null }).lean();
  if (!doc) throw new AppError("NOT_FOUND");
  return toTopicDto(doc);
}

export async function createTopic(ctx, { name, slug, order, division }) {
  if (!isDivision(division)) {
    throw new AppError("VALIDATION_ERROR", {
      fields: { division: "Division must be div1 or div2." },
    });
  }
  const normalizedSlug = slugify(slug || name);
  return runInTransaction(async (dbSession) => {
    try {
      const [created] = await Topic.create(
        [
          {
            name: String(name).trim(),
            slug: normalizedSlug,
            division,
            order: Number.isFinite(Number(order)) ? Number(order) : 0,
            deletedAt: null,
          },
        ],
        { session: dbSession },
      );

      await audit({
        actorId: ctx.actor.id,
        action: AUDIT_ACTIONS.TOPIC_CREATE,
        entityType: "Topic",
        entityId: created._id,
        summary: `Created topic ${created.name}`,
        correlationId: ctx.correlationId,
        session: dbSession,
      });

      return toTopicDto(created.toObject());
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new AppError("CONFLICT", {
          message: "A topic with this slug already exists.",
          fields: { slug: "A topic with this slug already exists." },
        });
      }
      throw err;
    }
  });
}

export async function updateTopic(ctx, id, patch) {
  return runInTransaction(async (dbSession) => {
    const doc = await Topic.findOne({ _id: id, deletedAt: null }).session(dbSession);
    if (!doc) throw new AppError("NOT_FOUND");

    if (patch.name !== undefined) doc.name = String(patch.name).trim();
    if (patch.slug !== undefined) doc.slug = slugify(patch.slug);
    if (patch.order !== undefined) doc.order = Number(patch.order);
    const previousDivision = doc.division;
    if (patch.division !== undefined) {
      if (!isDivision(patch.division)) {
        throw new AppError("VALIDATION_ERROR", {
          fields: { division: "Division must be div1 or div2." },
        });
      }
      doc.division = patch.division;
    }

    try {
      await doc.save({ session: dbSession });
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new AppError("CONFLICT", {
          message: "A topic with this slug already exists in that division.",
          fields: { slug: "A topic with this slug already exists." },
        });
      }
      throw err;
    }

    if (isDivision(doc.division) && doc.division !== previousDivision) {
      await Problem.updateMany(
        { topicId: doc._id, deletedAt: null },
        { $set: { division: doc.division } },
        { session: dbSession },
      );
    }

    await audit({
      actorId: ctx.actor.id,
      action: AUDIT_ACTIONS.TOPIC_UPDATE,
      entityType: "Topic",
      entityId: doc._id,
      summary: `Updated topic ${doc.name}`,
      correlationId: ctx.correlationId,
      session: dbSession,
    });

    return toTopicDto(doc.toObject());
  });
}

export async function deleteTopic(ctx, id) {
  return runInTransaction(async (dbSession) => {
    const doc = await Topic.findOne({ _id: id, deletedAt: null }).session(dbSession);
    if (!doc) throw new AppError("NOT_FOUND");

    const hasProblems = await Problem.exists({ topicId: doc._id, deletedAt: null }).session(dbSession);
    if (hasProblems) {
      throw new AppError("INVALID_STATE", {
        message: "Remove or delete all problems in this topic before deleting it.",
      });
    }

    doc.deletedAt = ctx.now;
    await doc.save({ session: dbSession });

    await audit({
      actorId: ctx.actor.id,
      action: AUDIT_ACTIONS.TOPIC_DELETE,
      entityType: "Topic",
      entityId: doc._id,
      summary: `Deleted topic ${doc.name}`,
      correlationId: ctx.correlationId,
      session: dbSession,
    });

    return { id: String(doc._id) };
  });
}

// ---- Admin Problems ----
export async function listAdminProblems(ctx, { page = 1, limit = 20, topicId, status, division } = {}) {
  await connectDb();
  const filter = { deletedAt: null };
  if (topicId) filter.topicId = topicId;
  if (status) filter.status = status;
  if (isDivision(division)) filter.division = division;

  const skip = (page - 1) * limit;
  const [rows, total] = await Promise.all([
    Problem.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    Problem.countDocuments(filter),
  ]);

  return paginated(
    rows.map((p) => toProblemProgressDto(p, null, { includeAdmin: true })),
    total,
    { page, limit },
  );
}

export async function getAdminProblem(ctx, id) {
  await connectDb();
  const doc = await Problem.findOne({ _id: id, deletedAt: null }).lean();
  if (!doc) throw new AppError("NOT_FOUND");
  return toProblemProgressDto(doc, null, { includeAdmin: true });
}

export async function createProblem(ctx, { title, topicId, platform, url, value, externalRef }) {
  return runInTransaction(async (dbSession) => {
    const topic = await Topic.findOne({ _id: topicId, deletedAt: null }).session(dbSession);
    if (!topic) {
      throw new AppError("NOT_FOUND", { message: "Selected topic was not found." });
    }

    const [created] = await Problem.create(
      [
        {
          title: String(title).trim(),
          topicId: topic._id,
          division: topic.division,
          platform,
          url: String(url).trim(),
          value: value ?? null,
          externalRef: externalRef ?? {},
          status: "draft",
          deletedAt: null,
        },
      ],
      { session: dbSession },
    );

    await audit({
      actorId: ctx.actor.id,
      action: AUDIT_ACTIONS.PROBLEM_CREATE,
      entityType: "Problem",
      entityId: created._id,
      summary: `Added problem ${created.title} · ${topic.name}`,
      correlationId: ctx.correlationId,
      session: dbSession,
    });

    return toProblemProgressDto(created.toObject(), null, { includeAdmin: true });
  });
}

export async function createProblemsBulk(
  ctx,
  { topicId, platform, value, status = "published", items },
) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError("VALIDATION_ERROR", {
      fields: { items: "Add at least one problem." },
    });
  }
  if (items.length > 50) {
    throw new AppError("VALIDATION_ERROR", {
      fields: { items: "You can add at most 50 problems at once." },
    });
  }

  return runInTransaction(async (dbSession) => {
    const topic = await Topic.findOne({ _id: topicId, deletedAt: null }).session(dbSession);
    if (!topic) {
      throw new AppError("NOT_FOUND", { message: "Selected topic was not found." });
    }

    const docs = items.map((item) => ({
      title: String(item.title).trim(),
      topicId: topic._id,
      division: topic.division,
      platform,
      url: String(item.url).trim(),
      value: value ?? null,
      externalRef: item.externalRef ?? {},
      status: status === "published" ? "published" : "draft",
      deletedAt: null,
    }));

    // Mongoose 9: multi-doc create inside a session requires ordered: true.
    const created = await Problem.create(docs, { session: dbSession, ordered: true });
    const createdList = Array.isArray(created) ? created : [created];

    await audit({
      actorId: ctx.actor.id,
      action: AUDIT_ACTIONS.PROBLEM_CREATE,
      entityType: "Problem",
      entityId: createdList[0]?._id,
      summary: `Bulk-added ${createdList.length} problem(s) to ${topic.name}`,
      correlationId: ctx.correlationId,
      session: dbSession,
      meta: { count: createdList.length, topicId: String(topic._id), platform, status },
    });

    return {
      count: createdList.length,
      items: createdList.map((doc) => toProblemProgressDto(doc.toObject(), null, { includeAdmin: true })),
    };
  });
}

export async function updateProblem(ctx, id, patch) {
  return runInTransaction(async (dbSession) => {
    const doc = await Problem.findOne({ _id: id, deletedAt: null }).session(dbSession);
    if (!doc) throw new AppError("NOT_FOUND");

    if (patch.topicId !== undefined) {
      const topic = await Topic.findOne({ _id: patch.topicId, deletedAt: null }).session(dbSession);
      if (!topic) throw new AppError("NOT_FOUND", { message: "Selected topic was not found." });
      doc.topicId = topic._id;
      doc.division = topic.division;
    }
    if (patch.title !== undefined) doc.title = String(patch.title).trim();
    if (patch.platform !== undefined) doc.platform = patch.platform;
    if (patch.url !== undefined) doc.url = String(patch.url).trim();
    if (patch.value !== undefined) doc.value = patch.value ?? null;
    if (patch.externalRef !== undefined) doc.externalRef = patch.externalRef;

    await doc.save({ session: dbSession });

    await audit({
      actorId: ctx.actor.id,
      action: AUDIT_ACTIONS.PROBLEM_UPDATE,
      entityType: "Problem",
      entityId: doc._id,
      summary: `Updated problem ${doc.title}`,
      correlationId: ctx.correlationId,
      session: dbSession,
    });

    return toProblemProgressDto(doc.toObject(), null, { includeAdmin: true });
  });
}

export async function publishProblem(ctx, id) {
  return runInTransaction(async (dbSession) => {
    const doc = await Problem.findOne({ _id: id, deletedAt: null }).session(dbSession);
    if (!doc) throw new AppError("NOT_FOUND");
    if (doc.status === "published") {
      throw new AppError("INVALID_STATE", { message: "Problem is already published." });
    }
    doc.status = "published";
    await doc.save({ session: dbSession });

    await audit({
      actorId: ctx.actor.id,
      action: AUDIT_ACTIONS.PROBLEM_PUBLISH,
      entityType: "Problem",
      entityId: doc._id,
      summary: `Published problem ${doc.title}`,
      correlationId: ctx.correlationId,
      session: dbSession,
    });

    return toProblemProgressDto(doc.toObject(), null, { includeAdmin: true });
  });
}

export async function deleteProblem(ctx, id) {
  return runInTransaction(async (dbSession) => {
    const doc = await Problem.findOne({ _id: id, deletedAt: null }).session(dbSession);
    if (!doc) throw new AppError("NOT_FOUND");
    doc.deletedAt = ctx.now;
    await doc.save({ session: dbSession });

    await audit({
      actorId: ctx.actor.id,
      action: AUDIT_ACTIONS.PROBLEM_DELETE,
      entityType: "Problem",
      entityId: doc._id,
      summary: `Deleted problem ${doc.title}`,
      correlationId: ctx.correlationId,
      session: dbSession,
    });

    return { id: String(doc._id) };
  });
}

// ---- Student Progress & Solve Check ----
export async function getMyProgress(ctx) {
  await connectDb();
  const divisionFilter = studentDivisionFilter(ctx.actor);
  const [topics, problems, verifications] = await Promise.all([
    Topic.find({ deletedAt: null, ...divisionFilter }).sort({ order: 1, name: 1 }).lean(),
    Problem.find({ status: "published", deletedAt: null, ...divisionFilter })
      .sort({ createdAt: 1, _id: 1 })
      .lean(),
    ProblemVerification.find({ userId: ctx.actor.id }).lean(),
  ]);

  const verifMap = new Map(verifications.map((v) => [String(v.problemId), v]));
  const byTopic = new Map(topics.map((t) => [String(t._id), { total: 0, solved: 0 }]));

  let totalSolved = 0;
  let totalProblems = 0;
  const problemItems = [];

  for (const p of problems) {
    const bucket = byTopic.get(String(p.topicId));
    if (!bucket) continue;
    totalProblems += 1;
    bucket.total += 1;
    const verification = verifMap.get(String(p._id)) ?? null;
    if (verification?.status === "solved") {
      totalSolved += 1;
      bucket.solved += 1;
    }
    problemItems.push(toProblemProgressDto(p, verification));
  }

  return {
    solved: totalSolved,
    total: totalProblems,
    topics: topics.map((t) => {
      const counts = byTopic.get(String(t._id)) ?? { solved: 0, total: 0 };
      return {
        id: String(t._id),
        name: t.name,
        slug: t.slug,
        order: t.order ?? 0,
        solved: counts.solved,
        total: counts.total,
      };
    }),
    // Flat sheet used by client hydrate (avoids per-topic N+1).
    problems: problemItems,
  };
}

export async function listTopicProblems(ctx, topicId, { page = 1, limit = 50 } = {}) {
  await connectDb();
  const topic = await Topic.findOne({
    _id: topicId,
    deletedAt: null,
    ...studentDivisionFilter(ctx.actor),
  }).lean();
  if (!topic) throw new AppError("NOT_FOUND");

  const filter = {
    topicId: topic._id,
    status: "published",
    deletedAt: null,
    ...studentDivisionFilter(ctx.actor),
  };
  const skip = (page - 1) * limit;
  const [problems, total] = await Promise.all([
    Problem.find(filter).sort({ createdAt: 1, _id: 1 }).skip(skip).limit(limit).lean(),
    Problem.countDocuments(filter),
  ]);

  const problemIds = problems.map((p) => p._id);
  const verifs = problemIds.length
    ? await ProblemVerification.find({ userId: ctx.actor.id, problemId: { $in: problemIds } }).lean()
    : [];
  const verifMap = new Map(verifs.map((v) => [String(v.problemId), v]));

  return paginated(
    problems.map((p) => toProblemProgressDto(p, verifMap.get(String(p._id)) ?? null)),
    total,
    { page, limit },
  );
}

export async function getProblemProgress(ctx, id) {
  await connectDb();
  const problem = await Problem.findOne({
    _id: id,
    status: "published",
    deletedAt: null,
    ...studentDivisionFilter(ctx.actor),
  }).lean();
  if (!problem) throw new AppError("NOT_FOUND");
  const verif = await ProblemVerification.findOne({
    userId: ctx.actor.id,
    problemId: problem._id,
  }).lean();
  return toProblemProgressDto(problem, verif);
}

export async function checkSolve(ctx, problemId, { fetchUserSubmissionsImpl = fetchUserSubmissions } = {}) {
  await connectDb();
  const problem = await Problem.findOne({
    _id: problemId,
    status: "published",
    deletedAt: null,
    ...studentDivisionFilter(ctx.actor),
  }).lean();
  if (!problem) throw new AppError("NOT_FOUND");

  const existingVerif = await ProblemVerification.findOne({
    userId: ctx.actor.id,
    problemId: problem._id,
  }).lean();

  // LeetCode checks are unavailable in v1 and award no progress (B7).
  if (problem.platform === "leetcode") {
    return {
      result: "unavailable",
      message: "LeetCode provisional solve checks are unavailable in v1; no progress awarded.",
      problem: toProblemProgressDto(problem, existingVerif),
    };
  }

  const user = await User.findById(ctx.actor.id).lean();
  const cfHandle = user?.handles?.codeforces?.trim();
  if (!cfHandle) {
    return {
      result: "unlinked",
      message: "Link your Codeforces handle on your profile before running a solve check.",
      problem: toProblemProgressDto(problem, existingVerif),
    };
  }

  const rl = await consumeRateLimit(RATE_LIMIT_SCOPES.SOLVE_CHECK, String(ctx.actor.id), {
    now: ctx.now,
  });
  if (!rl.allowed) {
    throw new AppError("RATE_LIMITED", { retryAfterSeconds: rl.retryAfterSeconds });
  }

  // Tests inject a flat list fetcher; production pages through full history so older ACs match.
  const submissions =
    fetchUserSubmissionsImpl === fetchUserSubmissions
      ? await fetchUserSubmissionsPaginated(cfHandle, {
          pageSize: 1000,
          maxPages: 20,
          shouldStop: (all) => all.some((sub) => isSolveEligible({ problem, submission: sub })),
        })
      : await fetchUserSubmissionsImpl(cfHandle, { count: 1000 });

  const matching = submissions
    .filter((sub) => isSolveEligible({ problem, submission: sub }))
    .sort((a, b) => (a.creationTimeSeconds ?? 0) - (b.creationTimeSeconds ?? 0))[0];

  if (matching) {
    const solvedAt = matching.creationTimeSeconds
      ? new Date(matching.creationTimeSeconds * 1000)
      : ctx.now;

    const updated = await runInTransaction(async (dbSession) => {
      const doc = await ProblemVerification.findOneAndUpdate(
        { userId: ctx.actor.id, problemId: problem._id },
        {
          $set: {
            status: "solved",
            platform: problem.platform,
            solvedAt,
            verifiedAt: ctx.now,
            lastCheckedAt: ctx.now,
            failureReason: null,
          },
          $inc: { attempts: 1 },
        },
        { upsert: true, new: true, session: dbSession },
      ).lean();

      await recordActivity({
        userId: ctx.actor.id,
        type: ACTIVITY_TYPES.PROBLEM_SOLVED,
        refId: problem._id,
        occurredAt: solvedAt,
        session: dbSession,
      });

      return doc;
    });

    return {
      result: "solved",
      problem: toProblemProgressDto(problem, updated),
    };
  }

  // Keep existing solved verification intact if already solved previously.
  if (existingVerif?.status === "solved") {
    const updated = await ProblemVerification.findByIdAndUpdate(
      existingVerif._id,
      { $set: { lastCheckedAt: ctx.now }, $inc: { attempts: 1 } },
      { new: true },
    ).lean();
    return {
      result: "solved",
      problem: toProblemProgressDto(problem, updated),
    };
  }

  const failed = await ProblemVerification.findOneAndUpdate(
    { userId: ctx.actor.id, problemId: problem._id },
    {
      $set: {
        status: "failed",
        platform: problem.platform,
        solvedAt: null,
        lastCheckedAt: ctx.now,
        failureReason: "No accepted Codeforces submission found for this problem yet.",
      },
      $inc: { attempts: 1 },
    },
    { upsert: true, new: true },
  ).lean();

  return {
    result: "failed",
    message: "No accepted submission found yet on Codeforces.",
    problem: toProblemProgressDto(problem, failed),
  };
}

/**
 * Sync Codeforces ACs for streak + progress sheet:
 * 1) matching sheet problems → verification + problem_solved
 * 2) other unique ACs inside the 18-week lookback → problem_solved only
 * Older history is ignored so a first sync does not invent a lifetime streak.
 */
export async function syncCodeforcesSolves(
  ctx,
  { fetchUserSubmissionsImpl = fetchUserSubmissions, force = false } = {},
) {
  await connectDb();
  const user = await User.findById(ctx.actor.id).lean();
  const cfHandle = user?.handles?.codeforces?.trim();
  if (!cfHandle) {
    return { synced: false, reason: "unlinked", sheetSolved: 0, freeSolves: 0, handle: cfHandle ?? null };
  }

  if (!force) {
    const rl = await consumeRateLimit(RATE_LIMIT_SCOPES.CF_STREAK_SYNC, String(ctx.actor.id), {
      now: ctx.now,
    });
    if (!rl.allowed) {
      return {
        synced: false,
        reason: "rate_limited",
        retryAfterSeconds: rl.retryAfterSeconds,
        sheetSolved: 0,
        freeSolves: 0,
        handle: cfHandle,
      };
    }
  }

  const now = ctx.now ?? new Date();
  const lookbackStartSec = Math.floor(now.getTime() / 1000) - CF_STREAK_LOOKBACK_DAYS * 86400;

  const actorDivision = ctx.actor?.division;
  const sheetProblems = await Problem.find({
    status: "published",
    deletedAt: null,
    platform: "codeforces",
    ...(isDivision(actorDivision) ? { division: actorDivision } : {}),
  }).lean();

  const sheetByKey = new Map();
  for (const problem of sheetProblems) {
    const contestId = Number(problem.externalRef?.contestId);
    const index = String(problem.externalRef?.index ?? "")
      .trim()
      .toUpperCase();
    if (!contestId || !index) continue;
    sheetByKey.set(`${contestId}:${index}`, problem);
  }
  const unmatchedSheetKeys = new Set(sheetByKey.keys());

  let submissions = [];
  try {
    // Production pages through history — sheet ACs are often older than the newest 200.
    // Tests inject a flat fetcher and keep a single call.
    if (fetchUserSubmissionsImpl === fetchUserSubmissions) {
      submissions = await fetchUserSubmissionsPaginated(cfHandle, {
        pageSize: 1000,
        maxPages: 20,
        shouldStop: (_all, batch) => {
          for (const sub of batch) {
            if (sub?.verdict !== "OK" || sub.contestId == null || !sub.index) continue;
            const key = `${Number(sub.contestId)}:${String(sub.index).trim().toUpperCase()}`;
            unmatchedSheetKeys.delete(key);
          }
          const oldest = batch[batch.length - 1]?.creationTimeSeconds;
          // Stop once every sheet problem is matched and we are past the streak lookback window.
          return unmatchedSheetKeys.size === 0 && typeof oldest === "number" && oldest < lookbackStartSec;
        },
      });
    } else {
      submissions = await fetchUserSubmissionsImpl(cfHandle, { count: 1000 });
    }
  } catch {
    return {
      synced: false,
      reason: "upstream_error",
      sheetSolved: 0,
      freeSolves: 0,
      handle: cfHandle,
    };
  }

  // First AC per problem (oldest in the fetched window).
  const earliestOkByKey = new Map();
  for (const sub of submissions) {
    if (sub?.verdict !== "OK" || sub.contestId == null || !sub.index) continue;
    if (typeof sub.creationTimeSeconds !== "number") continue;
    const key = `${Number(sub.contestId)}:${String(sub.index).trim().toUpperCase()}`;
    const prev = earliestOkByKey.get(key);
    if (!prev || sub.creationTimeSeconds < prev.creationTimeSeconds) {
      earliestOkByKey.set(key, sub);
    }
  }

  let sheetSolved = 0;
  let freeSolves = 0;

  for (const [key, sub] of earliestOkByKey.entries()) {
    const sheetProblem = sheetByKey.get(key);
    const solvedAt = new Date(sub.creationTimeSeconds * 1000);

    if (sheetProblem) {
      await ProblemVerification.findOneAndUpdate(
        { userId: ctx.actor.id, problemId: sheetProblem._id },
        {
          $set: {
            status: "solved",
            platform: "codeforces",
            solvedAt,
            verifiedAt: now,
            lastCheckedAt: now,
            failureReason: null,
          },
          $inc: { attempts: 1 },
        },
        { upsert: true },
      );
      await recordActivity({
        userId: ctx.actor.id,
        type: ACTIVITY_TYPES.PROBLEM_SOLVED,
        refId: sheetProblem._id,
        occurredAt: solvedAt,
      });
      sheetSolved += 1;
      continue;
    }

    // Non-sheet CF ACs only count inside the streak heatmap window.
    if (sub.creationTimeSeconds < lookbackStartSec) continue;
    const [contestId, index] = key.split(":");
    const recorded = await recordActivity({
      userId: ctx.actor.id,
      type: ACTIVITY_TYPES.PROBLEM_SOLVED,
      refId: codeforcesSolveRefId(contestId, index),
      occurredAt: solvedAt,
    });
    if (recorded) freeSolves += 1;
  }

  return {
    synced: true,
    reason: "ok",
    sheetSolved,
    freeSolves,
    checked: earliestOkByKey.size,
    handle: cfHandle,
  };
}

// ---- Admin Progress ----
export async function listProgressByStudent(ctx, { page = 1, limit = 20, q } = {}) {
  await connectDb();
  const filter = { role: "student" };
  if (q && String(q).trim()) {
    const rx = new RegExp(escapeRegex(String(q).trim()), "i");
    filter.$or = [{ name: rx }, { email: rx }];
  }

  const skip = (page - 1) * limit;
  const [students, totalStudents, publishedProblems] = await Promise.all([
    User.find(filter).sort({ name: 1 }).skip(skip).limit(limit).lean(),
    User.countDocuments(filter),
    Problem.find({ status: "published", deletedAt: null }).select("_id").lean(),
  ]);

  const publishedIds = publishedProblems.map((p) => p._id);
  const studentIds = students.map((s) => s._id);

  const solvedAgg =
    studentIds.length && publishedIds.length
      ? await ProblemVerification.aggregate([
          {
            $match: {
              userId: { $in: studentIds },
              problemId: { $in: publishedIds },
              status: "solved",
            },
          },
          { $group: { _id: "$userId", count: { $sum: 1 } } },
        ])
      : [];

  const solvedByUser = new Map(solvedAgg.map((row) => [String(row._id), row.count]));

  return paginated(
    students.map((s) => ({
      userId: String(s._id),
      name: s.name,
      solved: solvedByUser.get(String(s._id)) ?? 0,
      total: publishedIds.length,
    })),
    totalStudents,
    { page, limit },
  );
}

export async function getStudentProgress(ctx, userId, { page = 1, limit = 50 } = {}) {
  await connectDb();
  const student = await User.findById(userId).lean();
  if (!student) throw new AppError("NOT_FOUND");

  const filter = { status: "published", deletedAt: null };
  const skip = (page - 1) * limit;
  const [problems, total] = await Promise.all([
    Problem.find(filter).sort({ createdAt: 1, _id: 1 }).skip(skip).limit(limit).lean(),
    Problem.countDocuments(filter),
  ]);

  const verifs = problems.length
    ? await ProblemVerification.find({
        userId: student._id,
        problemId: { $in: problems.map((p) => p._id) },
      }).lean()
    : [];
  const verifMap = new Map(verifs.map((v) => [String(v.problemId), v]));

  return paginated(
    problems.map((p) => toProblemProgressDto(p, verifMap.get(String(p._id)) ?? null)),
    total,
    { page, limit },
  );
}
