"use client";

import { useEffect, useMemo, useState } from "react";
import { Flame, Link2, RefreshCw, Users } from "lucide-react";
import { PlatformShell } from "@/components/layout/PlatformShell.js";
import { PageHeader } from "@/components/layout/AppShell.js";
import { Card, Stat } from "@/components/ui/Card.js";
import { Tabs } from "@/components/ui/Tabs.js";
import { Button, ButtonLink } from "@/components/ui/Button.js";
import { Badge } from "@/components/ui/Badge.js";
import { EmptyState } from "@/components/ui/EmptyState.js";
import { Callout } from "@/components/ui/Callout.js";
import { Skeleton } from "@/components/ui/Skeleton.js";
import { ActivityHeatmap } from "@/components/charts/ActivityHeatmap.js";
import { usePlatform } from "@/components/providers/PlatformProvider.js";
import { formatRelativeTime } from "@/lib/status.js";

const STREAK_TABS = [
  { id: "individual", label: "Individual streak" },
  { id: "team", label: "Team streak" },
];

function formatSyncMessage(sync, handle) {
  if (!handle) return "No Codeforces handle linked. Update it on Profile, then sync.";
  if (!sync) return `Linked handle: ${handle}`;
  if (sync.reason === "rate_limited") {
    return `Using cached streak for ${handle}. Try sync again in a minute.`;
  }
  if (sync.reason === "upstream_error") {
    return `Could not reach Codeforces for ${handle}. Showing last saved streak.`;
  }
  if (sync.reason === "unlinked") {
    return "No Codeforces handle linked. Update it on Profile, then sync.";
  }
  const imported = Number(sync.sheetSolved ?? 0) + Number(sync.freeSolves ?? 0);
  return `Synced ${handle}: ${imported} solve${imported === 1 ? "" : "s"} imported this run.`;
}

function syncTone(sync, handle) {
  if (!handle || sync?.reason === "unlinked") return "warn";
  if (sync?.reason === "rate_limited" || sync?.reason === "upstream_error") return "warn";
  return "ok";
}

function recentActiveDays(cells = [], limit = 7) {
  return [...cells]
    .filter((c) => Number(c.count) > 0)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .slice(0, limit);
}

function todayCell(cells = []) {
  if (!cells.length) return null;
  return cells[cells.length - 1] ?? null;
}

function StatSkeleton() {
  return (
    <Card className="flex flex-col justify-between gap-3" aria-hidden="true">
      <Skeleton className="h-3 w-24" />
      <Skeleton className="h-8 w-20" />
    </Card>
  );
}

function LiveStat({ label, value, hint, trend, pulse }) {
  return (
    <div className={pulse ? "ncc-fade-up" : undefined}>
      <Stat label={label} value={value} hint={hint} trend={trend} />
    </div>
  );
}

export function StreakView({ initialTab = "individual" }) {
  const { store, currentUser, currentTeam, refreshStreak, pushToast } = usePlatform();
  const [tab, setTab] = useState(initialTab);
  const [refreshing, setRefreshing] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [statPulse, setStatPulse] = useState(0);

  const linkedHandle =
    store.streakMeta?.handle || currentUser?.handles?.codeforces || null;
  const individual = store.individualStreak ?? { current: 0, longest: 0, activeDays: 0 };
  const liveTeam = store.teamStreak;
  const teamName = liveTeam?.teamName || currentTeam?.name || "Team";
  const teamCurrent = liveTeam?.current ?? currentTeam?.streak?.current ?? 0;
  const teamLongest = liveTeam?.longest ?? currentTeam?.streak?.longest ?? 0;
  const teamActiveDays =
    liveTeam?.activeDays ?? (store.heatmapTeam ?? []).filter((c) => c.count > 0).length;
  const syncedLabel = formatRelativeTime(store.streakMeta?.syncedAt, now);
  const heatmapKey = `${linkedHandle ?? "none"}-${store.streakMeta?.syncedAt ?? "0"}-${tab}`;
  const hasLiveData = Boolean(
    store.streakMeta?.syncedAt ||
      (store.heatmapIndividual?.length ?? 0) > 0 ||
      (store.heatmapTeam?.length ?? 0) > 0,
  );
  const showSkeletons = refreshing && !hasLiveData;
  const activeCells = tab === "team" ? store.heatmapTeam : store.heatmapIndividual;
  const recent = useMemo(() => recentActiveDays(activeCells), [activeCells]);
  const today = useMemo(() => todayCell(activeCells), [activeCells]);
  const qualifiedToday = Number(today?.count ?? 0) > 0;
  const currentForTab = tab === "team" ? teamCurrent : individual.current ?? 0;

  async function runSync({ silent = false } = {}) {
    setRefreshing(true);
    try {
      const res = await refreshStreak({ force: true });
      if (!res.ok) {
        const msg = res.error || "Unable to refresh streak.";
        setStatusMessage(msg);
        if (!silent) pushToast?.("bad", "Streak sync failed", msg);
        return;
      }
      const handle = res.data?.handle || res.data?.sync?.handle || linkedHandle;
      const msg = formatSyncMessage(res.data?.sync, handle);
      setStatusMessage(msg);
      setNow(Date.now());
      setStatPulse((n) => n + 1);
      if (!silent) {
        pushToast?.(
          "ok",
          "Streak updated",
          `${res.data?.individual?.current ?? 0} day current · ${res.data?.individual?.activeDays ?? 0} active days`,
        );
      }
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setRefreshing(true);
      try {
        const res = await refreshStreak({ force: true });
        if (cancelled) return;
        if (!res.ok) {
          setStatusMessage(res.error || "Unable to refresh streak.");
          return;
        }
        const handle = res.data?.handle || res.data?.sync?.handle || null;
        setStatusMessage(formatSyncMessage(res.data?.sync, handle));
        setNow(Date.now());
        setStatPulse((n) => n + 1);
      } finally {
        if (!cancelled) setRefreshing(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [refreshStreak, currentUser?.handles?.codeforces]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  return (
    <PlatformShell
      mode="student"
      breadcrumbs={[
        { label: "Dashboard", href: "/dashboard" },
        { label: tab === "team" ? "Team streak" : "My streak" },
      ]}
    >
      <PageHeader
        title={tab === "team" ? "Team Activity Streak" : "My Activity Streak"}
        description="Streak days come from Codeforces solves (including progress-sheet problems) and lecture attendance over the past 18 weeks."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Tabs items={STREAK_TABS} activeId={tab} onChange={setTab} ariaLabel="Streak mode" />
            <Button type="button" variant="secondary" size="sm" disabled={refreshing} onClick={() => runSync()}>
              <RefreshCw aria-hidden="true" size={14} className={refreshing ? "animate-spin" : undefined} />
              {refreshing ? "Syncing…" : "Sync Codeforces"}
            </Button>
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted">
        {linkedHandle ? (
          <span className="inline-flex items-center gap-1 font-mono text-fg-2">
            <Link2 aria-hidden="true" size={12} />
            {linkedHandle}
          </span>
        ) : (
          <span className="text-warning">No Codeforces handle linked</span>
        )}
        {syncedLabel ? (
          <span className="font-mono tabular-nums">
            Updated {syncedLabel}
            {refreshing ? " · refreshing…" : ""}
          </span>
        ) : refreshing ? (
          <span className="ncc-soft-pulse">Pulling live activity…</span>
        ) : null}
        {hasLiveData ? (
          <Badge tone={qualifiedToday ? "success" : currentForTab > 0 ? "warning" : "neutral"} dot>
            {qualifiedToday
              ? "Qualified today"
              : currentForTab > 0
                ? "At risk — qualify today"
                : "No active streak"}
          </Badge>
        ) : null}
      </div>

      {refreshing ? (
        <div className="mb-4 h-0.5 overflow-hidden rounded-full bg-border" aria-hidden="true">
          <div className="ncc-sync-bar h-full w-1/3 bg-primary" />
        </div>
      ) : null}

      {statusMessage ? (
        <Callout tone={syncTone(store.streakMeta?.sync, linkedHandle)} className="mb-4">
          {refreshing ? "Syncing Codeforces activity…" : statusMessage}
        </Callout>
      ) : null}

      {tab === "team" && !currentTeam ? (
        <EmptyState
          icon={Users}
          title="No active team"
          description="Join or create a team to start building a shared Group competition streak."
          action={<ButtonLink href="/teams">Go to My team</ButtonLink>}
        />
      ) : tab === "team" ? (
        <>
          <section className="grid gap-4 sm:grid-cols-3" key={`team-stats-${statPulse}`}>
            {showSkeletons ? (
              <>
                <StatSkeleton />
                <StatSkeleton />
                <StatSkeleton />
              </>
            ) : (
              <>
                <LiveStat
                  pulse
                  label="Current Team Streak"
                  value={`${teamCurrent} days`}
                  hint={teamName}
                  trend={teamCurrent > 0 ? "up" : undefined}
                />
                <LiveStat
                  pulse
                  label="Longest Team Streak"
                  value={`${teamLongest} days`}
                  hint="Live from shared activity"
                />
                <LiveStat
                  pulse
                  label="Active Days (18w)"
                  value={teamActiveDays}
                  hint={`${currentTeam?.members?.length ?? 0} / ${currentTeam?.maxMembers ?? "—"} members`}
                />
              </>
            )}
          </section>

          {recent.length > 0 ? (
            <Card className="flex flex-col gap-2 ncc-fade-up">
              <h2 className="m-0 text-sm font-semibold">Recent team activity</h2>
              <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
                {recent.map((day) => (
                  <li
                    key={day.date}
                    className="rounded-[2px] border border-border bg-sunken px-2.5 py-1 font-mono text-xs tabular-nums text-fg-2"
                  >
                    {day.date}
                    <span className="ml-1.5 text-fg">{day.count}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          <Card className={`flex flex-col gap-3 ${refreshing ? "opacity-85" : ""}`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users aria-hidden="true" size={18} className="text-primary" />
                <h2 className="m-0 text-base font-semibold">{teamName} · 18-Week Activity</h2>
              </div>
              {refreshing ? (
                <span className="inline-flex items-center gap-1.5 text-xs text-muted">
                  <RefreshCw aria-hidden="true" size={12} className="animate-spin" />
                  Live sync
                </span>
              ) : (
                <span className="font-mono text-xs tabular-nums text-muted">
                  {teamActiveDays} active · {teamCurrent}d current
                </span>
              )}
            </div>
            <ActivityHeatmap
              key={`team-${heatmapKey}`}
              cells={store.heatmapTeam ?? []}
              loading={refreshing}
              caption="Filled cells are campus days where any team member logged a qualifying solve or attendance."
            />
          </Card>
        </>
      ) : (
        <>
          <section className="grid gap-4 sm:grid-cols-3" key={`ind-stats-${statPulse}`}>
            {showSkeletons ? (
              <>
                <StatSkeleton />
                <StatSkeleton />
                <StatSkeleton />
              </>
            ) : (
              <>
                <LiveStat
                  pulse
                  label="Current Streak"
                  value={`${individual.current ?? 0} days`}
                  hint={linkedHandle ? `CF · ${linkedHandle}` : "Link a Codeforces handle on Profile"}
                  trend={(individual.current ?? 0) > 0 ? "up" : undefined}
                />
                <LiveStat
                  pulse
                  label="Longest Streak"
                  value={`${individual.longest ?? 0} days`}
                  hint="Personal best in window"
                />
                <LiveStat
                  pulse
                  label="Active Days (18w)"
                  value={
                    individual.activeDays ??
                    (store.heatmapIndividual ?? []).filter((c) => c.count > 0).length
                  }
                  hint={syncedLabel ? `Synced ${syncedLabel}` : "Last 126 days"}
                />
              </>
            )}
          </section>

          {recent.length > 0 ? (
            <Card className="flex flex-col gap-2 ncc-fade-up">
              <h2 className="m-0 text-sm font-semibold">Recent qualifying days</h2>
              <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
                {recent.map((day) => (
                  <li
                    key={day.date}
                    className="rounded-[2px] border border-border bg-sunken px-2.5 py-1 font-mono text-xs tabular-nums text-fg-2"
                  >
                    {day.date}
                    <span className="ml-1.5 text-fg">{day.count}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          <Card className={`flex flex-col gap-3 dark:border-white/20 dark:bg-[#111c33] dark:shadow-[0_0_24px_rgba(255,59,48,0.16)] ${refreshing ? "opacity-85" : ""}`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Flame aria-hidden="true" size={18} className="text-warning dark:text-[#FF6B35] dark:drop-shadow-[0_0_6px_rgba(255,59,48,0.65)]" />
                <h2 className="m-0 text-base font-semibold">Individual Qualifying Activity</h2>
              </div>
              {refreshing ? (
                <span className="inline-flex items-center gap-1.5 text-xs text-muted">
                  <RefreshCw aria-hidden="true" size={12} className="animate-spin" />
                  Live sync
                </span>
              ) : (
                <span className="font-mono text-xs tabular-nums text-muted">
                  {individual.activeDays ?? 0} active · {individual.current ?? 0}d current
                </span>
              )}
            </div>
            <ActivityHeatmap
              key={`ind-${heatmapKey}`}
              cells={store.heatmapIndividual ?? []}
              loading={refreshing}
              caption="Each cell is a campus day. Solves and lecture attendance both count."
            />
          </Card>
        </>
      )}
    </PlatformShell>
  );
}
