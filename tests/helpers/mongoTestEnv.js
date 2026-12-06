import crypto from "node:crypto";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { resetConfigCache } from "@/lib/config/env.js";
import { connectDb, disconnectDb } from "@/lib/db/connect.js";

const MONGO_LAUNCH_TIMEOUT_MS = 60_000;
const MONGO_START_ATTEMPTS = 3;

export function randomKey32() {
  return crypto.randomBytes(32).toString("base64");
}

export function applyTestEnv(overrides = {}) {
  const sessionSecret = crypto.randomBytes(36).toString("base64url");
  const attKey = randomKey32();
  const twofaKey = randomKey32();

  const defaults = {
    NODE_ENV: "test",
    MONGODB_URI: "mongodb://127.0.0.1:27017/ncc_test?replicaSet=testset",
    SESSION_SECRET: sessionSecret,
    APP_URL: "http://localhost:3000",
    CAMPUS_TIMEZONE: "Africa/Addis_Ababa",
    BCRYPT_COST: "4",
    ATTENDANCE_CODE_ENCRYPTION_KEY: attKey,
    ATTENDANCE_DEFAULT_VALID_SECONDS: "600",
    ATTENDANCE_MAX_ATTEMPTS: "5",
    ATTENDANCE_LOCKOUT_SECONDS: "900",
    ADMIN_2FA_ENABLED: "true",
    TWOFA_ENCRYPTION_KEY: twofaKey,
    REGISTRATION_MODE: "open",
    RESTRICTED_CONTACT_EMAIL: "dsa-heads@ncc.edu",
    STREAK_QUALIFYING_TYPES: "problem_solved,attendance",
  };

  for (const [k, v] of Object.entries({ ...defaults, ...overrides })) {
    if (v === undefined || v === null) {
      delete process.env[k];
    } else {
      process.env[k] = String(v);
    }
  }
  resetConfigCache();
}

async function createReplSet() {
  return MongoMemoryReplSet.create({
    // Default launchTimeout is 10s; cold/low-memory hosts often need longer.
    instanceOpts: [{ launchTimeout: MONGO_LAUNCH_TIMEOUT_MS }],
    replSet: {
      count: 1,
      storageEngine: "wiredTiger",
      // Keep mongod lean so successive suite boots don't thrash on ~2Gi available RAM.
      args: ["--wiredTigerCacheSizeGB", "0.25"],
    },
  });
}

async function startReplSetWithRetry() {
  let lastError;
  for (let attempt = 1; attempt <= MONGO_START_ATTEMPTS; attempt += 1) {
    let replSet;
    try {
      replSet = await createReplSet();
      return replSet;
    } catch (err) {
      lastError = err;
      try {
        await replSet?.stop();
      } catch {
        // ignore cleanup failures between retries
      }
      if (attempt < MONGO_START_ATTEMPTS) {
        await new Promise((r) => setTimeout(r, 750 * attempt));
      }
    }
  }
  throw lastError;
}

export async function startTestMongo(envOverrides = {}) {
  // Interrupted parallel downloads can leave a corrupt cache whose MD5 no longer
  // matches the checkfile. Prefer a clean boot over failing the whole suite.
  if (process.env.MONGOMS_MD5_CHECK == null) {
    process.env.MONGOMS_MD5_CHECK = "0";
  }

  const replSet = await startReplSetWithRetry();
  const uri = replSet.getUri("ncc_dsa_test");
  applyTestEnv({ MONGODB_URI: uri, ...envOverrides });
  await connectDb(uri);

  return {
    uri,
    replSet,
    async clear() {
      const collections = mongoose.connection.collections;
      for (const col of Object.values(collections)) {
        await col.deleteMany({});
      }
    },
    async stop() {
      await disconnectDb();
      await replSet.stop();
      resetConfigCache();
    },
  };
}
