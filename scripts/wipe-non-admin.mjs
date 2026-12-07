import fs from "node:fs";
import path from "node:path";

function loadDotEnv() {
  const envPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (!(key in process.env)) process.env[key] = val;
  }
}

loadDotEnv();

const { connectDb, disconnectDb } = await import("../lib/db/connect.js");
const { User } = await import("../models/User.js");
const { Session } = await import("../models/Session.js");
const { Topic } = await import("../models/Topic.js");
const { Problem } = await import("../models/Problem.js");
const { ProblemVerification } = await import("../models/ProblemVerification.js");
const { Lecture } = await import("../models/Lecture.js");
const { AttendanceSession } = await import("../models/AttendanceSession.js");
const { AttendanceRecord } = await import("../models/AttendanceRecord.js");
const { Contest } = await import("../models/Contest.js");
const { ContestResult } = await import("../models/ContestResult.js");
const { Team } = await import("../models/Team.js");
const { TeamMembership } = await import("../models/TeamMembership.js");
const { TeamContestResult } = await import("../models/TeamContestResult.js");
const { RatingHistory } = await import("../models/RatingHistory.js");
const { ActivityEvent } = await import("../models/ActivityEvent.js");
const { Announcement } = await import("../models/Announcement.js");
const { Notification } = await import("../models/Notification.js");
const { AuditLog } = await import("../models/AuditLog.js");
const { RateLimit } = await import("../models/RateLimit.js");

async function wipe() {
  await connectDb();

  const admins = await User.find({ role: "admin" }).select("email name").lean();
  console.log(
    "Keeping admins:",
    admins.map((a) => a.email).join(", ") || "(none)",
  );

  const contentOps = [
    ["Session", Session],
    ["Topic", Topic],
    ["Problem", Problem],
    ["ProblemVerification", ProblemVerification],
    ["Lecture", Lecture],
    ["AttendanceSession", AttendanceSession],
    ["AttendanceRecord", AttendanceRecord],
    ["Contest", Contest],
    ["ContestResult", ContestResult],
    ["Team", Team],
    ["TeamMembership", TeamMembership],
    ["TeamContestResult", TeamContestResult],
    ["RatingHistory", RatingHistory],
    ["ActivityEvent", ActivityEvent],
    ["Announcement", Announcement],
    ["Notification", Notification],
    ["AuditLog", AuditLog],
    ["RateLimit", RateLimit],
  ];

  for (const [name, Model] of contentOps) {
    const res = await Model.deleteMany({});
    console.log(`cleared ${name}: ${res.deletedCount}`);
  }

  const usersRes = await User.deleteMany({ role: { $ne: "admin" } });
  console.log(`deleted non-admin users: ${usersRes.deletedCount}`);

  const remaining = await User.find({}).select("email role status").lean();
  console.log(
    "remaining users:",
    remaining.map((u) => `${u.email} (${u.role}/${u.status})`).join(", "),
  );

  await disconnectDb();
}

wipe().catch((err) => {
  console.error(err);
  process.exit(1);
});
