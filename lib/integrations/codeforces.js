import crypto from "node:crypto";
import { getEnv } from "@/lib/config/env.js";
import { AppError } from "@/lib/http/errors.js";

const DEFAULT_TIMEOUT_MS = 20_000;
const BASE_URL = "https://codeforces.com/api";

function buildCodeforcesUrl(method, params, { signed = true } = {}) {
  const url = new URL(`${BASE_URL}/${method}`);
  const allParams = new Map();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) allParams.set(k, String(v));
  }

  const cf = getEnv().codeforces;
  if (signed && cf?.apiKey && cf?.apiSecret) {
    const rand = crypto.randomBytes(3).toString("hex");
    allParams.set("apiKey", cf.apiKey);
    allParams.set("time", String(Math.floor(Date.now() / 1000)));
    const sorted = [...allParams.entries()].sort(([a], [b]) => a.localeCompare(b));
    const queryStr = sorted.map(([k, v]) => `${k}=${v}`).join("&");
    const sigBase = `${rand}/${method}?${queryStr}#${cf.apiSecret}`;
    const hash = crypto.createHash("sha512").update(sigBase).digest("hex");
    allParams.set("apiSig", `${rand}${hash}`);
  }

  for (const [k, v] of allParams.entries()) {
    url.searchParams.set(k, v);
  }
  return url.toString();
}

async function readCodeforcesPayload(response) {
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  return payload;
}

async function callCodeforcesApi(
  method,
  params,
  { timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = globalThis.fetch, signed = true } = {},
) {
  const url = buildCodeforcesUrl(method, params, { signed });
  let lastErr = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        method: "GET",
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      });
      const payload = await readCodeforcesPayload(response);

      if (payload?.status === "OK") {
        return payload.result;
      }

      const comment = typeof payload?.comment === "string" ? payload.comment.trim() : "";
      if (comment) {
        throw new AppError("UPSTREAM_ERROR", {
          message: `Codeforces: ${comment}`,
        });
      }

      if (!response.ok) {
        lastErr = new Error(`HTTP ${response.status}`);
        if (response.status >= 500 && attempt === 0) continue;
        throw new AppError("UPSTREAM_ERROR", {
          message: "Codeforces API returned an error response.",
        });
      }

      throw new AppError("UPSTREAM_ERROR", {
        message: "Codeforces API request failed.",
      });
    } catch (err) {
      if (err instanceof AppError) throw err;
      lastErr = err;
      if (attempt === 0) continue;
    }
  }

  throw new AppError("UPSTREAM_ERROR", {
    message:
      lastErr?.name === "TimeoutError" || lastErr?.name === "AbortError"
        ? "Codeforces API request timed out."
        : "Unable to reach Codeforces API.",
  });
}

/**
 * Fetches a page of submissions for a Codeforces handle.
 * `from` is 1-based (Codeforces API). Max `count` per request is 1000.
 */
export async function fetchUserSubmissions(
  handle,
  { count = 200, from = 1, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl } = {},
) {
  const safeCount = Math.max(1, Math.min(Number(count) || 200, 1000));
  const safeFrom = Math.max(1, Number(from) || 1);
  const result = await callCodeforcesApi(
    "user.status",
    { handle: String(handle).trim(), from: safeFrom, count: safeCount },
    { timeoutMs, fetchImpl, signed: true },
  );
  if (!Array.isArray(result)) return [];
  return result.map((sub) => ({
    id: sub.id,
    contestId: sub.contestId ?? sub.problem?.contestId ?? null,
    index: sub.problem?.index ?? null,
    verdict: sub.verdict ?? null,
    creationTimeSeconds: sub.creationTimeSeconds ?? null,
  }));
}

/**
 * Walks `user.status` pages until exhausted, max pages reached, or `shouldStop` returns true.
 * Needed because sheet solves (and older ACs) often sit beyond the first 200 submissions.
 */
export async function fetchUserSubmissionsPaginated(
  handle,
  {
    pageSize = 1000,
    maxPages = 20,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    fetchImpl,
    shouldStop,
  } = {},
) {
  const all = [];
  const size = Math.max(1, Math.min(Number(pageSize) || 1000, 1000));
  const pages = Math.max(1, Math.min(Number(maxPages) || 20, 50));

  for (let page = 0; page < pages; page += 1) {
    const from = page * size + 1;
    const batch = await fetchUserSubmissions(handle, {
      count: size,
      from,
      timeoutMs,
      fetchImpl,
    });
    if (!batch.length) break;
    all.push(...batch);
    if (typeof shouldStop === "function" && shouldStop(all, batch)) break;
    if (batch.length < size) break;
  }

  return all;
}

/**
 * Maps Codeforces contest.standings rows to party-level entries.
 * Team/gym contests expose party.teamName + members; individual rounds are usually solo parties.
 */
function mapStandingsParties(result) {
  const rows = Array.isArray(result?.rows) ? result.rows : [];
  const entries = [];
  for (const row of rows) {
    const handles = (Array.isArray(row?.party?.members) ? row.party.members : [])
      .map((m) => String(m?.handle ?? "").trim())
      .filter(Boolean);
    if (!handles.length) continue;
    const teamName = row?.party?.teamName ? String(row.party.teamName).trim() : null;
    const platformTeamId =
      row?.party?.teamId !== undefined && row?.party?.teamId !== null
        ? Number(row.party.teamId)
        : null;
    entries.push({
      rank: Number(row.rank ?? 0),
      points: Number(row.points ?? 0),
      penalty: Number(row.penalty ?? 0),
      teamName,
      platformTeamId: Number.isFinite(platformTeamId) ? platformTeamId : null,
      handles,
    });
  }
  return entries;
}

/**
 * Fetches standings for a Codeforces contest or gym.
 *
 * Public round contests must be requested anonymously with ONLY `contestId`.
 * Gym / mashup contests (e.g. codeforces.com/gym/739557) require a signed API call.
 */
export async function fetchContestStandings(platformContestId, { timeoutMs = 45_000, fetchImpl } = {}) {
  const contestId = String(platformContestId).trim();
  const params = { contestId };

  try {
    const result = await callCodeforcesApi("contest.standings", params, {
      timeoutMs,
      fetchImpl,
      signed: false,
    });
    return mapStandingsParties(result);
  } catch (err) {
    const notFound =
      err instanceof AppError &&
      err.code === "UPSTREAM_ERROR" &&
      /not found/i.test(String(err.message || ""));
    if (!notFound) throw err;

    const cf = getEnv().codeforces;
    if (!cf?.apiKey || !cf?.apiSecret) {
      throw new AppError("UPSTREAM_ERROR", {
        message:
          `Codeforces contest/gym ${contestId} was not found via the public API. ` +
          "Gym contests require CODEFORCES_API_KEY and CODEFORCES_API_SECRET.",
      });
    }

    // Gym / private mashups: retry authenticated.
    const result = await callCodeforcesApi("contest.standings", params, {
      timeoutMs,
      fetchImpl,
      signed: true,
    });
    return mapStandingsParties(result);
  }
}

/**
 * Lightweight handle existence check.
 */
export async function fetchUserInfo(handle, { timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl } = {}) {
  const result = await callCodeforcesApi(
    "user.info",
    { handles: String(handle).trim() },
    { timeoutMs, fetchImpl, signed: true },
  );
  if (!Array.isArray(result) || result.length === 0) return null;
  const user = result[0];
  return {
    handle: user.handle ?? null,
    rating: user.rating ?? null,
    maxRating: user.maxRating ?? null,
    rank: user.rank ?? null,
  };
}
