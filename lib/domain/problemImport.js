/**
 * Parse admin bulk-import lines for Codeforces / LeetCode problems.
 *
 * Supported CF lines:
 *   750A
 *   750A New Year and Hurry
 *   750/A Title here
 *   https://codeforces.com/problemset/problem/750/A
 *   https://codeforces.com/contest/750/problem/A
 *
 * Supported LeetCode lines:
 *   two-sum
 *   https://leetcode.com/problems/two-sum/
 */

const CF_URL_RE =
  /codeforces\.com\/(?:problemset\/problem|contest)\/(\d+)\/(?:problem\/)?([A-Za-z0-9]+)/i;
const CF_TOKEN_RE = /^(\d+)\s*[/\s]?\s*([A-Za-z0-9]+)\b(.*)$/;
const LC_URL_RE = /leetcode\.com\/problems\/([a-z0-9-]+)/i;

export function buildCodeforcesUrl(contestId, index) {
  return `https://codeforces.com/problemset/problem/${contestId}/${index}`;
}

export function buildLeetcodeUrl(titleSlug) {
  return `https://leetcode.com/problems/${titleSlug}/`;
}

export function parseProblemImportLine(line, platform = "codeforces") {
  const raw = String(line ?? "").trim();
  if (!raw || raw.startsWith("#")) return null;

  if (platform === "leetcode") {
    const urlMatch = raw.match(LC_URL_RE);
    if (urlMatch) {
      const titleSlug = urlMatch[1].toLowerCase();
      return {
        title: titleSlug
          .split("-")
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join(" "),
        url: buildLeetcodeUrl(titleSlug),
        externalRef: { titleSlug },
      };
    }
    const slug = raw.split(/\s+/)[0].replace(/\/+$/, "").toLowerCase();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
      throw new Error(`Unrecognized LeetCode line: ${raw}`);
    }
    const rest = raw.slice(slug.length).trim();
    return {
      title:
        rest ||
        slug
          .split("-")
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join(" "),
      url: buildLeetcodeUrl(slug),
      externalRef: { titleSlug: slug },
    };
  }

  const urlMatch = raw.match(CF_URL_RE);
  if (urlMatch) {
    const contestId = Number(urlMatch[1]);
    const index = String(urlMatch[2]).toUpperCase();
    const titleFromRest = raw
      .replace(urlMatch[0], "")
      .replace(/^https?:\/\//i, "")
      .trim()
      .replace(/^[-–—:]+/, "")
      .trim();
    const title =
      titleFromRest && !/^https?:\/\//i.test(titleFromRest) && titleFromRest !== "https:"
        ? titleFromRest
        : `CF ${contestId}${index}`;
    return {
      title,
      url: buildCodeforcesUrl(contestId, index),
      externalRef: { contestId, index },
    };
  }

  const tokenMatch = raw.match(CF_TOKEN_RE);
  if (tokenMatch) {
    const contestId = Number(tokenMatch[1]);
    const index = String(tokenMatch[2]).toUpperCase();
    const title = String(tokenMatch[3] ?? "").trim();
    return {
      title: title || `CF ${contestId}${index}`,
      url: buildCodeforcesUrl(contestId, index),
      externalRef: { contestId, index },
    };
  }

  throw new Error(`Unrecognized Codeforces line: ${raw}`);
}

export function parseProblemImportText(text, platform = "codeforces") {
  const lines = String(text ?? "").split(/\r?\n/);
  const items = [];
  const errors = [];

  lines.forEach((line, idx) => {
    try {
      const parsed = parseProblemImportLine(line, platform);
      if (parsed) items.push(parsed);
    } catch (err) {
      errors.push({ line: idx + 1, message: err.message || "Invalid line." });
    }
  });

  return { items, errors };
}
