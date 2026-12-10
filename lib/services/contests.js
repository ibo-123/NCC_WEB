import { ACTIVITY_TYPES, recordActivity } from "@/lib/db/activity.js";
import { AUDIT_ACTIONS, audit } from "@/lib/db/audit.js";
import { connectDb } from "@/lib/db/connect.js";
import { NOTIFICATION_TYPES, notify } from "@/lib/db/notifications.js";
import { runInTransaction } from "@/lib/db/transactions.js";
import { isDivision, studentDivisionFilter } from "@/lib/domain/division.js";
import { AppError } from "@/lib/http/errors.js";
import { paginated } from "@/lib/http/pagination.js";
import { fetchContestStandings } from "@/lib/integrations/codeforces.js";
import { Contest } from "@/models/Contest.js";
import { ContestResult } from "@/models/ContestResult.js";
import { Team } from "@/models/Team.js";
import { TeamContestResult } from "@/models/TeamContestResult.js";
import { TeamMembership } from "@/models/TeamMembership.js";
import { User } from "@/models/User.js";

export const TEAM_WEEKLY_CONTEST_MINUTES = 10080;

/** Accept party-shaped CF rows or legacy flat { handle, rank, ... } rows from tests/mocks. */
export function normalizeStandingsParties(standings) {
  if (!Array.isArray(standings) || standings.length === 0) return [];
  const first = standings[0];
  const looksFlat = first && typeof first.handle === "string" && !Array.isArray(first.handles);
  if (looksFlat) {
    return standings
      .map((row) => {
        const handle = String(row.handle ?? "").trim();
        if (!handle) return null;
        return {
          rank: Number(row.rank) || 0,
          points: Number(row.points) || 0,
          penalty: Number(row.penalty) || 0,
          teamName: row.teamName ? String(row.teamName).trim() : null,
          platformTeamId: row.platformTeamId != null ? Number(row.platformTeamId) : null,
          handles: [handle],
        };
      })
      .filter(Boolean);
  }
  return standings
    .map((row) => {
      const handles = (Array.isArray(row.handles) ? row.handles : [])
        .map((h) => String(h ?? "").trim())
        .filter(Boolean);
      if (!handles.length) return null;
      return {
        rank: Number(row.rank) || 0,
        points: Number(row.points) || 0,
        penalty: Number(row.penalty) || 0,
        teamName: row.teamName ? String(row.teamName).trim() : null,
        platformTeamId: row.platformTeamId != null ? Number(row.platformTeamId) : null,
        handles,
      };
    })
    .filter(Boolean);
}

function partyKeyFor(party) {
  if (party.platformTeamId != null && Number.isFinite(Number(party.platformTeamId))) {
    return `cf:${Number(party.platformTeamId)}`;
  }
  if (party.teamName) return `name:${party.teamName.trim().toLowerCase()}`;
  return `solo:${party.handles[0].toLowerCase()}`;
}

function displayTeamName(party) {
  if (party.teamName) return party.teamName;
  if (party.handles.length === 1) return party.handles[0];
  return party.handles.join(" + ");
}

let contestResultIndexesReady = null;

/**
 * External (unregistered) rows store userId as null; a unique index on userId rejects those.
 * Team parties use partyKey; drop legacy unique(contestId, teamId) that blocked external CF teams.
 */
async function ensureContestResultIndexes() {
  if (contestResultIndexesReady) return contestResultIndexesReady;
  contestResultIndexesReady = (async () => {
    try {
      const indexes = await ContestResult.collection.indexes();
      for (const idx of indexes) {
        const isUserPair =
          idx.key?.contestId === 1 &&
          idx.key?.userId === 1 &&
          Object.keys(idx.key).length === 2;
        if (isUserPair && idx.unique && idx.name) {
          await ContestResult.collection.dropIndex(idx.name);
        }
      }
      await ContestResult.syncIndexes();

      const teamIndexes = await TeamContestResult.collection.indexes();
      for (const idx of teamIndexes) {
        const isLegacyTeamPair =
          idx.unique &&
          idx.key?.contestId === 1 &&
          idx.key?.teamId === 1 &&
          Object.keys(idx.key).length === 2;
        if (isLegacyTeamPair && idx.name) {
          await TeamContestResult.collection.dropIndex(idx.name);
        }
      }
      await TeamContestResult.syncIndexes();
    } catch {
      contestResultIndexesReady = null;
      throw new AppError("INTERNAL_ERROR", {
        message: "Could not update contest result indexes for external handles.",
      });
    }
  })();
  return contestResultIndexesReady;
}

export function deriveContestStatus(contest, now = new Date()) {
  const start = new Date(contest.startsAt).getTime();
  const end = start + Number(contest.durationMinutes) * 60 * 1000;
  const t = now.getTime();
  if (t < start) return "upcoming";
  if (t >= end) return "completed";
  return "active";
}

export function toContestDto(
  contest,
  { now = new Date(), myResult = null, myTeamResult = null, includeAdmin = false } = {},
) {
  const dto = {
    id: String(contest._id),
    title: contest.title,
    description: contest.description ?? "",
    mode: contest.mode,
    division: contest.division ?? null,
    platform: contest.platform,
    url: contest.url,
    invitationUrl: contest.invitationUrl ?? null,
    startsAt: new Date(contest.startsAt).toISOString(),
    durationMinutes: contest.durationMinutes,
    status: deriveContestStatus(contest, now),
    resultsPublished: contest.resultsState === "published",
    myResult,
    myTeamResult,
  };
  if (includeAdmin) {
    dto.platformContestId = contest.platformContestId;
    dto.publication = contest.publication;
    dto.resultsState = contest.resultsState;
    dto.lastFetchedAt = contest.lastFetchedAt
      ? new Date(contest.lastFetchedAt).toISOString()
      : null;
    dto.fetchSummary = contest.fetchSummary
      ? {
          processed: contest.fetchSummary.processed ?? 0,
          matched: contest.fetchSummary.matched ?? 0,
          unmatchedHandles: contest.fetchSummary.unmatchedHandles ?? [],
          ...(contest.fetchSummary.teamsMatched !== undefined
            ? { teamsMatched: contest.fetchSummary.teamsMatched }
            : {}),
        }
      : null;
  }
  return dto;
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ---- Student Reads ----
export async function listContests(ctx, { page = 1, limit = 20, mode } = {}) {
  await connectDb();
  const filter = { publication: "published", deletedAt: null, ...studentDivisionFilter(ctx.actor) };
  if (mode) filter.mode = mode;

  const skip = (page - 1) * limit;
  const [contests, total] = await Promise.all([
    Contest.find(filter).sort({ startsAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    Contest.countDocuments(filter),
  ]);

  const publishedResultContests = contests.filter((c) => c.resultsState === "published").map((c) => c._id);
  let myResultByContest = new Map();
  let myTeamResultByContest = new Map();

  if (publishedResultContests.length && ctx.actor?.id) {
    const [myRows, userDoc, activeMembership] = await Promise.all([
      ContestResult.find({
        contestId: { $in: publishedResultContests },
        userId: ctx.actor.id,
      }).lean(),
      User.findById(ctx.actor.id).select("name").lean(),
      TeamMembership.findOne({ userId: ctx.actor.id, status: "active" }).lean(),
    ]);
    myResultByContest = new Map(
      myRows.map((r) => [
        String(r.contestId),
        {
          rank: r.rank,
          points: r.points,
          penalty: r.penalty,
          handle: r.handle,
          name: userDoc?.name ?? "",
          isMe: true,
        },
      ]),
    );

    if (activeMembership) {
      const teamRows = await TeamContestResult.find({
        contestId: { $in: publishedResultContests },
        teamId: activeMembership.teamId,
      }).lean();
      myTeamResultByContest = new Map(
        teamRows.map((tr) => [
          String(tr.contestId),
          {
            teamId: tr.teamId ? String(tr.teamId) : null,
            teamName: tr.teamName,
            rank: tr.rank,
            points: tr.points,
            penalty: tr.penalty,
            memberCount: tr.memberCount,
            matchedMembers: tr.matchedMembers,
            handles: Array.isArray(tr.handles) ? tr.handles : [],
            isMine: true,
          },
        ]),
      );
    }
  }

  return paginated(
    contests.map((c) =>
      toContestDto(c, {
        now: ctx.now,
        myResult: myResultByContest.get(String(c._id)) ?? null,
        myTeamResult:
          c.mode === "team" ? myTeamResultByContest.get(String(c._id)) ?? null : null,
      }),
    ),
    total,
    { page, limit },
  );
}

export async function getContest(ctx, id) {
  await connectDb();
  const contest = await Contest.findOne({
    _id: id,
    publication: "published",
    deletedAt: null,
    ...studentDivisionFilter(ctx.actor),
  }).lean();
  if (!contest) throw new AppError("NOT_FOUND");

  let myResult = null;
  let myTeamResult = null;
  if (contest.resultsState === "published" && ctx.actor?.id) {
    const [row, userDoc, activeMembership] = await Promise.all([
      ContestResult.findOne({ contestId: contest._id, userId: ctx.actor.id }).lean(),
      User.findById(ctx.actor.id).select("name").lean(),
      TeamMembership.findOne({ userId: ctx.actor.id, status: "active" }).lean(),
    ]);
    if (row) {
      myResult = {
        rank: row.rank,
        points: row.points,
        penalty: row.penalty,
        handle: row.handle,
        name: userDoc?.name ?? "",
        isMe: true,
      };
    }
    if (contest.mode === "team" && activeMembership) {
      const tr = await TeamContestResult.findOne({
        contestId: contest._id,
        teamId: activeMembership.teamId,
      }).lean();
      if (tr) {
        myTeamResult = {
          teamId: tr.teamId ? String(tr.teamId) : null,
          teamName: tr.teamName,
          rank: tr.rank,
          points: tr.points,
          penalty: tr.penalty,
          memberCount: tr.memberCount,
          matchedMembers: tr.matchedMembers,
          handles: Array.isArray(tr.handles) ? tr.handles : [],
          isMine: true,
        };
      }
    }
  }

  return toContestDto(contest, { now: ctx.now, myResult, myTeamResult });
}

export async function listResults(ctx, contestId, { page = 1, limit = 50, q } = {}) {
  await connectDb();
  const contest = await Contest.findOne({
    _id: contestId,
    publication: "published",
    deletedAt: null,
  }).lean();
  if (!contest || contest.resultsState !== "published") {
    throw new AppError("NOT_FOUND");
  }

  const allMemberRows = await ContestResult.find({ contestId: contest._id })
    .sort({ rank: 1, _id: 1 })
    .lean();
  const userIds = allMemberRows.map((r) => r.userId).filter(Boolean);
  const users = userIds.length
    ? await User.find({ _id: { $in: userIds } }).select("name").lean()
    : [];
  const nameByUser = new Map(users.map((u) => [String(u._id), u.name]));

  const qLower = q ? String(q).trim().toLowerCase() : "";
  const formattedMembers = allMemberRows
    .map((r) => {
      const uid = r.userId ? String(r.userId) : null;
      return {
        userId: uid,
        registered: Boolean(uid),
        rank: r.rank,
        points: r.points,
        penalty: r.penalty,
        handle: r.handle,
        name: uid ? (nameByUser.get(uid) ?? r.handle) : r.handle,
        isMe: Boolean(uid) && uid === String(ctx.actor?.id),
      };
    })
    .filter((row) =>
      !qLower ||
      row.name.toLowerCase().includes(qLower) ||
      row.handle.toLowerCase().includes(qLower),
    );

  if (contest.mode === "individual") {
    const skip = (page - 1) * limit;
    const paged = formattedMembers.slice(skip, skip + limit);
    return paginated(paged, formattedMembers.length, { page, limit });
  }

  // mode === "team" — Codeforces party standings (team name + party rank).
  const [teamRows, myMembership, myUser] = await Promise.all([
    TeamContestResult.find({ contestId: contest._id }).sort({ rank: 1, _id: 1 }).lean(),
    ctx.actor?.id
      ? TeamMembership.findOne({ userId: ctx.actor.id, status: "active" }).lean()
      : null,
    ctx.actor?.id
      ? User.findById(ctx.actor.id).select("handles.codeforces").lean()
      : null,
  ]);
  const myHandle = myUser?.handles?.codeforces?.trim().toLowerCase() ?? null;

  const formattedTeams = teamRows
    .map((t) => {
      const handles = Array.isArray(t.handles) ? t.handles : [];
      const isMine = Boolean(
        (myMembership && t.teamId && String(t.teamId) === String(myMembership.teamId)) ||
          (myHandle && handles.some((h) => String(h).toLowerCase() === myHandle)),
      );
      return {
        teamId: t.teamId ? String(t.teamId) : null,
        partyKey: t.partyKey,
        teamName: t.teamName,
        handles,
        rank: t.rank,
        points: t.points,
        penalty: t.penalty,
        memberCount: t.memberCount,
        matchedMembers: t.matchedMembers,
        isMine,
      };
    })
    .filter(
      (t) =>
        !qLower ||
        t.teamName.toLowerCase().includes(qLower) ||
        t.handles.some((h) => String(h).toLowerCase().includes(qLower)),
    );

  return {
    teams: formattedTeams,
    members: formattedMembers,
  };
}

// ---- Admin Contests ----
export async function listAdminContests(ctx, { page = 1, limit = 20, mode, division } = {}) {
  await connectDb();
  const filter = { deletedAt: null };
  if (mode) filter.mode = mode;
  if (isDivision(division)) filter.division = division;

  const skip = (page - 1) * limit;
  const [rows, total] = await Promise.all([
    Contest.find(filter).sort({ startsAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    Contest.countDocuments(filter),
  ]);

  return paginated(
    rows.map((c) => toContestDto(c, { now: ctx.now, includeAdmin: true })),
    total,
    { page, limit },
  );
}

export async function getAdminContest(ctx, id) {
  await connectDb();
  const doc = await Contest.findOne({ _id: id, deletedAt: null }).lean();
  if (!doc) throw new AppError("NOT_FOUND");
  return toContestDto(doc, { now: ctx.now, includeAdmin: true });
}

export async function createContest(ctx, input) {
  const mode = input.mode === "team" ? "team" : "individual";
  const division = input.division;
  if (!isDivision(division)) {
    throw new AppError("VALIDATION_ERROR", {
      fields: { division: "Division must be div1 or div2." },
    });
  }
  const durationMinutes =
    input.durationMinutes ?? (mode === "team" ? TEAM_WEEKLY_CONTEST_MINUTES : 120);

  return runInTransaction(async (dbSession) => {
    const [created] = await Contest.create(
      [
        {
          title: String(input.title).trim(),
          description: String(input.description ?? "").trim(),
          mode,
          division,
          platform: "codeforces",
          platformContestId: String(input.platformContestId).trim(),
          url: String(input.url).trim(),
          invitationUrl: input.invitationUrl ? String(input.invitationUrl).trim() : null,
          startsAt: new Date(input.startsAt),
          durationMinutes: Number(durationMinutes),
          publication: "draft",
          resultsState: "not_fetched",
          lastFetchedAt: null,
          fetchSummary: null,
          deletedAt: null,
        },
      ],
      { session: dbSession },
    );

    await audit({
      actorId: ctx.actor.id,
      action: AUDIT_ACTIONS.CONTEST_CREATE,
      entityType: "Contest",
      entityId: created._id,
      summary: `Created contest ${created.title}`,
      correlationId: ctx.correlationId,
      session: dbSession,
    });

    return toContestDto(created.toObject(), { now: ctx.now, includeAdmin: true });
  });
}

export async function updateContest(ctx, id, patch) {
  return runInTransaction(async (dbSession) => {
    const doc = await Contest.findOne({ _id: id, deletedAt: null }).session(dbSession);
    if (!doc) throw new AppError("NOT_FOUND");

    if (patch.title !== undefined) doc.title = String(patch.title).trim();
    if (patch.description !== undefined) doc.description = String(patch.description ?? "").trim();
    if (patch.mode !== undefined) doc.mode = patch.mode;
    if (patch.division !== undefined) {
      if (!isDivision(patch.division)) {
        throw new AppError("VALIDATION_ERROR", {
          fields: { division: "Division must be div1 or div2." },
        });
      }
      doc.division = patch.division;
    }
    if (patch.platformContestId !== undefined) {
      doc.platformContestId = String(patch.platformContestId).trim();
    }
    if (patch.url !== undefined) doc.url = String(patch.url).trim();
    if (patch.invitationUrl !== undefined) {
      doc.invitationUrl = patch.invitationUrl ? String(patch.invitationUrl).trim() : null;
    }
    if (patch.startsAt !== undefined) doc.startsAt = new Date(patch.startsAt);
    if (patch.durationMinutes !== undefined) doc.durationMinutes = Number(patch.durationMinutes);

    await doc.save({ session: dbSession });

    await audit({
      actorId: ctx.actor.id,
      action: AUDIT_ACTIONS.CONTEST_UPDATE,
      entityType: "Contest",
      entityId: doc._id,
      summary: `Updated contest ${doc.title}`,
      correlationId: ctx.correlationId,
      session: dbSession,
    });

    return toContestDto(doc.toObject(), { now: ctx.now, includeAdmin: true });
  });
}

export async function publishContest(ctx, id) {
  return runInTransaction(async (dbSession) => {
    const doc = await Contest.findOne({ _id: id, deletedAt: null }).session(dbSession);
    if (!doc) throw new AppError("NOT_FOUND");
    if (doc.publication === "published") {
      throw new AppError("INVALID_STATE", { message: "Contest is already published." });
    }

    doc.publication = "published";
    await doc.save({ session: dbSession });

    const activeStudents = await User.find({
      role: "student",
      status: "active",
      division: doc.division,
    })
      .select("_id")
      .session(dbSession)
      .lean();
    await notify({
      userIds: activeStudents.map((s) => s._id),
      type: NOTIFICATION_TYPES.CONTEST_PUBLISHED,
      title: "Contest published",
      body: `${doc.title} is scheduled on Codeforces.`,
      href: `/contests/${doc._id}`,
      session: dbSession,
    });

    await audit({
      actorId: ctx.actor.id,
      action: AUDIT_ACTIONS.CONTEST_PUBLISH,
      entityType: "Contest",
      entityId: doc._id,
      summary: `Published contest ${doc.title}`,
      correlationId: ctx.correlationId,
      session: dbSession,
    });

    return toContestDto(doc.toObject(), { now: ctx.now, includeAdmin: true });
  });
}

export async function deleteContest(ctx, id) {
  return runInTransaction(async (dbSession) => {
    const doc = await Contest.findOne({ _id: id, deletedAt: null }).session(dbSession);
    if (!doc) throw new AppError("NOT_FOUND");
    doc.deletedAt = ctx.now;
    await doc.save({ session: dbSession });

    await audit({
      actorId: ctx.actor.id,
      action: AUDIT_ACTIONS.CONTEST_DELETE,
      entityType: "Contest",
      entityId: doc._id,
      summary: `Deleted contest ${doc.title}`,
      correlationId: ctx.correlationId,
      session: dbSession,
    });

    return { id: String(doc._id) };
  });
}

export async function listFetchedResults(ctx, contestId, { page = 1, limit = 50 } = {}) {
  await connectDb();
  const contest = await Contest.findOne({ _id: contestId, deletedAt: null }).lean();
  if (!contest) throw new AppError("NOT_FOUND");

  const skip = (page - 1) * limit;
  const [rows, total] = await Promise.all([
    ContestResult.find({ contestId: contest._id })
      .sort({ rank: 1, _id: 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    ContestResult.countDocuments({ contestId: contest._id }),
  ]);

  const userIds = rows.map((r) => r.userId).filter(Boolean);
  const users = userIds.length
    ? await User.find({ _id: { $in: userIds } }).select("name").lean()
    : [];
  const nameByUser = new Map(users.map((u) => [String(u._id), u.name]));

  const items = rows.map((r) => {
    const uid = r.userId ? String(r.userId) : null;
    return {
      userId: uid,
      registered: Boolean(uid),
      handle: r.handle,
      name: uid ? (nameByUser.get(uid) ?? r.handle) : r.handle,
      rank: r.rank,
      points: r.points,
      penalty: r.penalty,
      fetchedAt: new Date(r.fetchedAt).toISOString(),
    };
  });

  let teams = [];
  if (contest.mode === "team") {
    const teamRows = await TeamContestResult.find({ contestId: contest._id })
      .sort({ rank: 1, _id: 1 })
      .lean();
    teams = teamRows.map((t) => ({
      teamId: t.teamId ? String(t.teamId) : null,
      partyKey: t.partyKey,
      teamName: t.teamName,
      handles: Array.isArray(t.handles) ? t.handles : [],
      rank: t.rank,
      points: t.points,
      penalty: t.penalty,
      memberCount: t.memberCount,
      matchedMembers: t.matchedMembers,
      registered: Boolean(t.teamId),
    }));
  }

  return {
    ...paginated(items, total, { page, limit }),
    teams,
    fetchSummary: contest.fetchSummary ?? null,
    resultsState: contest.resultsState,
  };
}

export async function fetchResults(
  ctx,
  contestId,
  { fetchContestStandingsImpl = fetchContestStandings } = {},
) {
  await connectDb();
  await ensureContestResultIndexes();
  const contest = await Contest.findOne({ _id: contestId, deletedAt: null }).lean();
  if (!contest) throw new AppError("NOT_FOUND");
  if (contest.resultsState === "published") {
    throw new AppError("INVALID_STATE", {
      message: "Published results cannot be overwritten.",
    });
  }

  let standings;
  try {
    standings = await fetchContestStandingsImpl(contest.platformContestId);
  } catch (err) {
    if (err instanceof AppError && err.code === "UPSTREAM_ERROR") {
      const detail = String(err.message || "");
      if (/not found/i.test(detail) || /API_KEY|Gym contests require/i.test(detail)) {
        throw new AppError("UPSTREAM_ERROR", {
          message:
            detail.includes("Gym contests require")
              ? detail
              : `Codeforces has no public contest with ID ${contest.platformContestId}. For gyms use codeforces.com/gym/<id> and ensure API keys are set; invitation tokens are not contest IDs.`,
        });
      }
      throw err;
    }
    throw err;
  }

  const parties = normalizeStandingsParties(standings);

  const usersWithCf = await User.find({
    "handles.codeforces": { $type: "string" },
    division: contest.division,
  })
    .select("_id name handles.codeforces")
    .lean();
  const userByHandleLower = new Map(
    usersWithCf.map((u) => [u.handles.codeforces.trim().toLowerCase(), u]),
  );

  const resultRows = [];
  const matchedRows = [];
  const unmatchedHandles = [];
  const seenUsers = new Set();
  const seenHandles = new Set();
  const partyRows = [];

  for (const party of parties) {
    const partyMatchedUsers = [];
    for (const rawHandle of party.handles) {
      const handle = String(rawHandle ?? "").trim();
      if (!handle) continue;
      const key = handle.toLowerCase();
      if (seenHandles.has(key)) continue;
      seenHandles.add(key);

      const matchedUser = userByHandleLower.get(key);
      if (!matchedUser) {
        unmatchedHandles.push(handle);
        resultRows.push({
          handle,
          rank: party.rank,
          points: party.points,
          penalty: party.penalty,
        });
        continue;
      }
      const uid = String(matchedUser._id);
      if (seenUsers.has(uid)) continue;
      seenUsers.add(uid);
      const matched = {
        userId: matchedUser._id,
        handle: matchedUser.handles.codeforces,
        rank: party.rank,
        points: party.points,
        penalty: party.penalty,
      };
      matchedRows.push(matched);
      resultRows.push(matched);
      partyMatchedUsers.push(matchedUser._id);
    }

    partyRows.push({
      ...party,
      partyKey: partyKeyFor(party),
      teamName: displayTeamName(party),
      matchedUserIds: partyMatchedUsers,
    });
  }

  return runInTransaction(async (dbSession) => {
    const lockedContest = await Contest.findOne({ _id: contestId, deletedAt: null }).session(
      dbSession,
    );
    if (!lockedContest) throw new AppError("NOT_FOUND");
    if (lockedContest.resultsState === "published") {
      throw new AppError("INVALID_STATE", {
        message: "Published results cannot be overwritten.",
      });
    }

    await ContestResult.deleteMany({ contestId: lockedContest._id }).session(dbSession);
    if (resultRows.length > 0) {
      await ContestResult.insertMany(
        resultRows.map((r) => ({
          contestId: lockedContest._id,
          ...(r.userId ? { userId: r.userId } : {}),
          handle: r.handle,
          rank: Number(r.rank) || 0,
          points: Number(r.points) || 0,
          penalty: Number(r.penalty) || 0,
          fetchedAt: ctx.now,
        })),
        { session: dbSession, ordered: true },
      );
    }

    let teamsMatched;
    if (lockedContest.mode === "team") {
      await TeamContestResult.deleteMany({ contestId: lockedContest._id }).session(dbSession);

      const matchedIds = partyRows.flatMap((p) => p.matchedUserIds);
      const memberships = matchedIds.length
        ? await TeamMembership.find({
            userId: { $in: matchedIds },
            status: "active",
          })
            .session(dbSession)
            .lean()
        : [];
      const teamIds = [...new Set(memberships.map((m) => String(m.teamId)))];
      const activeTeams = teamIds.length
        ? await Team.find({ _id: { $in: teamIds }, status: "active", deletedAt: null })
            .session(dbSession)
            .lean()
        : [];
      const activeTeamMap = new Map(activeTeams.map((t) => [String(t._id), t]));
      const nccTeamByUser = new Map();
      for (const m of memberships) {
        if (!activeTeamMap.has(String(m.teamId))) continue;
        nccTeamByUser.set(String(m.userId), activeTeamMap.get(String(m.teamId)));
      }

      const teamDocs = partyRows.map((party) => {
        let nccTeam = null;
        for (const uid of party.matchedUserIds) {
          const t = nccTeamByUser.get(String(uid));
          if (t) {
            nccTeam = t;
            break;
          }
        }
        return {
          contestId: lockedContest._id,
          ...(nccTeam ? { teamId: nccTeam._id } : {}),
          teamName: party.teamName,
          platformTeamId: party.platformTeamId,
          partyKey: party.partyKey,
          handles: party.handles,
          points: Number(party.points) || 0,
          penalty: Number(party.penalty) || 0,
          rank: Number(party.rank) || 0,
          memberCount: party.handles.length,
          matchedMembers: party.matchedUserIds.length,
          fetchedAt: ctx.now,
        };
      });

      if (teamDocs.length > 0) {
        await TeamContestResult.insertMany(teamDocs, { session: dbSession, ordered: true });
      }
      teamsMatched = teamDocs.length;
    }

    const fetchSummary = {
      processed: parties.length,
      matched: matchedRows.length,
      unmatchedHandles: unmatchedHandles.slice(0, 50),
      ...(teamsMatched !== undefined ? { teamsMatched } : {}),
    };

    lockedContest.resultsState = "fetched";
    lockedContest.lastFetchedAt = ctx.now;
    lockedContest.fetchSummary = fetchSummary;
    await lockedContest.save({ session: dbSession });

    await audit({
      actorId: ctx.actor.id,
      action: AUDIT_ACTIONS.RESULTS_FETCH,
      entityType: "Contest",
      entityId: lockedContest._id,
      summary: `Fetched Codeforces standings for ${lockedContest.title} · ${matchedRows.length} matched`,
      correlationId: ctx.correlationId,
      session: dbSession,
    });

    return {
      processed: fetchSummary.processed,
      matched: fetchSummary.matched,
      unmatchedHandles: fetchSummary.unmatchedHandles,
      ...(teamsMatched !== undefined ? { teamsMatched } : {}),
      resultsState: lockedContest.resultsState,
    };
  });
}

export async function publishResults(ctx, contestId) {
  return runInTransaction(async (dbSession) => {
    const contest = await Contest.findOne({ _id: contestId, deletedAt: null }).session(dbSession);
    if (!contest) throw new AppError("NOT_FOUND");
    if (contest.resultsState !== "fetched") {
      throw new AppError("INVALID_STATE", {
        message: "Fetch contest results before publishing.",
      });
    }

    contest.resultsState = "published";
    await contest.save({ session: dbSession });

    const memberRows = await ContestResult.find({
      contestId: contest._id,
      userId: { $exists: true, $ne: null },
    })
      .session(dbSession)
      .lean();
    for (const r of memberRows) {
      await recordActivity({
        userId: r.userId,
        type: ACTIVITY_TYPES.CONTEST_RESULT,
        refId: contest._id,
        occurredAt: ctx.now,
        session: dbSession,
      });
    }

    if (contest.mode === "team") {
      const teamRows = await TeamContestResult.find({
        contestId: contest._id,
        teamId: { $exists: true, $ne: null },
      })
        .session(dbSession)
        .lean();
      for (const tr of teamRows) {
        const memberships = await TeamMembership.find({
          teamId: tr.teamId,
          status: "active",
        })
          .session(dbSession)
          .lean();
        for (const m of memberships) {
          await recordActivity({
            userId: m.userId,
            type: ACTIVITY_TYPES.TEAM_CONTEST_RESULT,
            refId: contest._id,
            teamId: tr.teamId,
            occurredAt: ctx.now,
            session: dbSession,
          });
        }
      }
    }

    // B15: publishing results creates NO student notification rows.
    await audit({
      actorId: ctx.actor.id,
      action: AUDIT_ACTIONS.RESULTS_PUBLISH,
      entityType: "Contest",
      entityId: contest._id,
      summary: `Published standings for ${contest.title}`,
      correlationId: ctx.correlationId,
      session: dbSession,
    });

    return toContestDto(contest.toObject(), { now: ctx.now, includeAdmin: true });
  });
}
