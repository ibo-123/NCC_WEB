/**
 * Maps domain status labels (aligned with DATABASE_SCHEMA.md §3 and design-reference)
 * to approved Badge tones in components/ui/Badge.js.
 */
export function statusToTone(status) {
  const normalized = String(status ?? "").trim().toLowerCase();
  const map = {
    published: "success",
    solved: "success",
    active: "info",
    "active account": "success",
    attended: "success",
    present: "success",
    matched: "success",
    ok: "success",
    upcoming: "warning",
    "starting soon": "warning",
    pending: "warning",
    "verification pending": "warning",
    important: "warning",
    warning: "warning",
    open: "info",
    info: "info",
    contest: "info",
    lecture: "info",
    attendance: "info",
    team: "info",
    individual: "neutral",
    general: "neutral",
    draft: "draft",
    "not open": "draft",
    completed: "completed",
    closed: "completed",
    unsolved: "unsolved",
    "not solved": "unsolved",
    "not submitted": "unsolved",
    "not recorded": "unsolved",
    failed: "danger",
    "verification failed": "danger",
    restricted: "danger",
    disbanded: "danger",
    missed: "danger",
    live: "danger",
    unavailable: "neutral",
  };
  return map[normalized] ?? "neutral";
}

export function formatShortDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(d);
}

export function formatDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
}

/** Compact relative time for live UI labels (e.g. streak sync). */
export function formatRelativeTime(iso, now = Date.now()) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const diffSec = Math.round((now - d.getTime()) / 1000);
  if (diffSec < 5) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 48) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export function getInitials(name) {
  if (!name) return "?";
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}
