import { AUDIT_ACTIONS, audit } from "@/lib/db/audit.js";
import { connectDb } from "@/lib/db/connect.js";
import { runInTransaction } from "@/lib/db/transactions.js";
import { isDivision } from "@/lib/domain/division.js";
import { AppError } from "@/lib/http/errors.js";
import { paginated } from "@/lib/http/pagination.js";
import { revokeUserSessions } from "@/lib/auth/session.js";
import { Team } from "@/models/Team.js";
import { TeamMembership } from "@/models/TeamMembership.js";
import { User } from "@/models/User.js";

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function toAdminUserDto(user) {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status,
    division: user.division ?? null,
    rating: user.ratingCurrent ?? null,
    restrictedAt: user.restrictedAt ? new Date(user.restrictedAt).toISOString() : null,
    lastLoginAt: user.lastLoginAt ? new Date(user.lastLoginAt).toISOString() : null,
    createdAt: user.createdAt ? new Date(user.createdAt).toISOString() : null,
  };
}

export function toAdminUserDetailDto(user) {
  return {
    ...toAdminUserDto(user),
    handles: {
      codeforces: user.handles?.codeforces ?? null,
      leetcode: user.handles?.leetcode ?? null,
    },
    restrictedReason: user.restrictedReason ?? null,
    twoFactorEnabled: Boolean(user.twoFactor?.enabled),
  };
}

export async function listUsers(ctx, { page = 1, limit = 20, q, role, status, division } = {}) {
  await connectDb();
  const filter = {};
  if (role) filter.role = role;
  if (status) filter.status = status;
  if (division === "unassigned") {
    filter.$or = [{ division: null }, { division: { $exists: false } }];
  } else if (isDivision(division)) {
    filter.division = division;
  }
  if (q && String(q).trim()) {
    const rx = new RegExp(escapeRegex(String(q).trim()), "i");
    const nameEmailHandle = [{ name: rx }, { email: rx }, { "handles.codeforces": rx }];
    if (filter.$or) {
      filter.$and = [{ $or: filter.$or }, { $or: nameEmailHandle }];
      delete filter.$or;
    } else {
      filter.$or = nameEmailHandle;
    }
  }

  const skip = (page - 1) * limit;
  const [rows, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    User.countDocuments(filter),
  ]);

  return paginated(rows.map(toAdminUserDetailDto), total, { page, limit });
}

export async function getUser(ctx, id) {
  await connectDb();
  const user = await User.findById(id).lean();
  if (!user) throw new AppError("NOT_FOUND");
  return toAdminUserDetailDto(user);
}

export async function restrictUser(ctx, id, { reason = null } = {}) {
  return runInTransaction(async (dbSession) => {
    const user = await User.findById(id).session(dbSession);
    if (!user) throw new AppError("NOT_FOUND");
    if (String(user._id) === String(ctx.actor.id)) {
      throw new AppError("INVALID_STATE", {
        message: "You cannot restrict your own account.",
      });
    }
    if (user.status === "restricted") {
      throw new AppError("INVALID_STATE", {
        message: "This user is already restricted.",
      });
    }

    user.status = "restricted";
    user.restrictedAt = ctx.now;
    user.restrictedReason = reason ? String(reason).trim() : null;
    await user.save({ session: dbSession });

    await audit({
      actorId: ctx.actor.id,
      action: AUDIT_ACTIONS.USER_RESTRICT,
      entityType: "User",
      entityId: user._id,
      summary: `Restricted account ${user.name}`,
      correlationId: ctx.correlationId,
      session: dbSession,
    });

    return toAdminUserDetailDto(user.toObject());
  });
}

export async function reopenUser(ctx, id) {
  return runInTransaction(async (dbSession) => {
    const user = await User.findById(id).session(dbSession);
    if (!user) throw new AppError("NOT_FOUND");
    if (user.status !== "restricted") {
      throw new AppError("INVALID_STATE", {
        message: "User account is not restricted.",
      });
    }

    user.status = "active";
    user.restrictedAt = null;
    user.restrictedReason = null;
    await user.save({ session: dbSession });

    await audit({
      actorId: ctx.actor.id,
      action: AUDIT_ACTIONS.USER_REOPEN,
      entityType: "User",
      entityId: user._id,
      summary: `Reopened account ${user.name}`,
      correlationId: ctx.correlationId,
      session: dbSession,
    });

    return toAdminUserDetailDto(user.toObject());
  });
}

export async function setUserRole(ctx, id, role) {
  return runInTransaction(async (dbSession) => {
    const user = await User.findById(id).session(dbSession);
    if (!user) throw new AppError("NOT_FOUND");
    user.role = role;
    await user.save({ session: dbSession });
    await revokeUserSessions(user._id, { now: ctx.now, dbSession });
    await audit({
      actorId: ctx.actor?.id ?? null,
      action: AUDIT_ACTIONS.USER_ROLE_CHANGE,
      entityType: "User",
      entityId: user._id,
      summary: `Changed role of ${user.name} to ${role}`,
      correlationId: ctx.correlationId ?? "script",
      session: dbSession,
    });
    return toAdminUserDetailDto(user.toObject());
  });
}

export async function setUserDivision(ctx, id, division) {
  if (!isDivision(division)) {
    throw new AppError("VALIDATION_ERROR", {
      fields: { division: "Division must be div1 or div2." },
    });
  }

  return runInTransaction(async (dbSession) => {
    const user = await User.findById(id).session(dbSession);
    if (!user) throw new AppError("NOT_FOUND");
    if (user.role !== "student") {
      throw new AppError("INVALID_STATE", {
        message: "Only student accounts are assigned to a division.",
      });
    }

    const previous = user.division ?? null;
    if (previous === division) {
      return toAdminUserDetailDto(user.toObject());
    }

    user.division = division;
    await user.save({ session: dbSession });

    // Changing division drops any active team membership (teams are division-scoped).
    const membership = await TeamMembership.findOne({
      userId: user._id,
      status: "active",
    }).session(dbSession);
    if (membership) {
      membership.status = "left";
      membership.leftAt = ctx.now;
      await membership.save({ session: dbSession });

      const team = await Team.findById(membership.teamId).session(dbSession);
      if (team && team.status === "active") {
        if (String(team.captainId) === String(user._id)) {
          team.status = "disbanded";
          team.deletedAt = ctx.now;
          team.memberCount = 0;
          await team.save({ session: dbSession });
          await TeamMembership.updateMany(
            { teamId: team._id, status: "active" },
            { $set: { status: "left", leftAt: ctx.now } },
            { session: dbSession },
          );
        } else {
          team.memberCount = Math.max(0, Number(team.memberCount ?? 1) - 1);
          await team.save({ session: dbSession });
        }
      }
    }

    await audit({
      actorId: ctx.actor.id,
      action: AUDIT_ACTIONS.USER_DIVISION_CHANGE,
      entityType: "User",
      entityId: user._id,
      summary: `Set division of ${user.name} to ${division}`,
      meta: { previous, division },
      correlationId: ctx.correlationId,
      session: dbSession,
    });

    return toAdminUserDetailDto(user.toObject());
  });
}
