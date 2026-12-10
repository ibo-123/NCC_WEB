"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Download, Upload } from "lucide-react";
import { PlatformShell } from "@/components/layout/PlatformShell.js";
import { PageHeader } from "@/components/layout/AppShell.js";
import { Card, Stat } from "@/components/ui/Card.js";
import { Badge } from "@/components/ui/Badge.js";
import { Button } from "@/components/ui/Button.js";
import { Callout } from "@/components/ui/Callout.js";
import { Modal } from "@/components/ui/Modal.js";
import { ResponsiveTable } from "@/components/ui/ResponsiveTable.js";
import { usePlatform } from "@/components/providers/PlatformProvider.js";
import { formatDateTime } from "@/lib/status.js";

export default function AdminResultsPage() {
  const { store, fetchContestResults, publishContestResults, loadContestResults } = usePlatform();
  const [selectedId, setSelectedId] = useState(
    () => store.contests.find((c) => c.resultsState !== "published")?.id ?? store.contests[0]?.id ?? "",
  );
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState("");
  const [confirmPublish, setConfirmPublish] = useState(false);

  const contest = store.contests.find((c) => c.id === selectedId) ?? store.contests[0] ?? null;
  const rows = contest ? (store.contestResults[contest.id] ?? []) : [];
  const teamRows = contest ? (store.teamContestResults[contest.id] ?? []) : [];

  const contestId = contest?.id ?? null;
  useEffect(() => {
    if (contestId) {
      loadContestResults(contestId, true);
    }
  }, [contestId, loadContestResults]);

  async function runFetch() {
    if (!contest) return;
    setFetchError("");
    setLoading(true);
    const res = await fetchContestResults(contest.id);
    setLoading(false);
    if (!res.ok) setFetchError(res.error);
  }

  return (
    <PlatformShell
      mode="admin"
      breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "Contest Results" }]}
    >
      <PageHeader
        title="Contest Results Pipeline"
        description="Fetch Codeforces standings (including handles not registered on the site), inspect matches, then publish final standings."
      />

      <Card className="flex flex-wrap items-end justify-between gap-4">
        <label className="flex min-w-[min(320px,100%)] flex-1 flex-col gap-1.5 text-[13px] font-semibold">
          <span>Select contest</span>
          <select
            value={contest?.id ?? ""}
            onChange={(e) => {
              setSelectedId(e.target.value);
              setFetchError("");
            }}
            className="h-10 rounded-[2px] border border-border-strong bg-surface px-3 font-mono text-[13px] text-fg"
          >
            {store.contests.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title} ({c.mode} · {c.resultsState.replace("_", " ")})
              </option>
            ))}
          </select>
        </label>

        {contest ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              onClick={runFetch}
              loading={loading}
              disabled={contest.resultsState === "published"}
              variant="outline"
            >
              <Download aria-hidden="true" size={15} />
              Fetch standings
            </Button>
            <Button
              onClick={() => setConfirmPublish(true)}
              disabled={contest.resultsState !== "fetched"}
            >
              <Upload aria-hidden="true" size={15} />
              Publish results
            </Button>
          </div>
        ) : null}
      </Card>

      {fetchError ? (
        <Callout tone="danger" role="alert" title="Codeforces fetch failed">
          {fetchError}
        </Callout>
      ) : null}

      {contest ? (
        <>
          <section className="grid gap-4 sm:grid-cols-3">
            <Stat
              label="Results State"
              value={contest.resultsState.replace("_", " ")}
              hint={contest.lastFetchedAt ? `Fetched ${formatDateTime(contest.lastFetchedAt)}` : "Not yet fetched"}
            />
            <Stat
              label="Matched Participants"
              value={contest.fetchSummary ? `${contest.fetchSummary.matched} / ${contest.fetchSummary.processed}` : "—"}
              hint={contest.mode === "team" && contest.fetchSummary?.teamsMatched ? `${contest.fetchSummary.teamsMatched} teams ranked` : "Codeforces handle match"}
            />
            <Stat
              label="Unmatched Handles"
              value={contest.fetchSummary ? contest.fetchSummary.unmatchedHandles.length : "—"}
              hint={
                contest.fetchSummary?.unmatchedHandles?.length
                  ? contest.fetchSummary.unmatchedHandles.slice(0, 3).join(", ")
                  : "None"
              }
            />
          </section>

          {contest.resultsState === "published" ? (
            <Callout tone="ok" title="Standings published">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 aria-hidden="true" size={15} />
                Final standings for {contest.title} are live for students and locked from overwrite.
              </span>
            </Callout>
          ) : null}

          {contest.mode === "team" ? (
            <ResponsiveTable
              caption="Codeforces team standings"
              rows={teamRows}
              rowKey={(r) => r.partyKey ?? r.teamId ?? r.teamName}
              empty="Fetch standings from Codeforces to preview team rows."
              columns={[
                { key: "rank", header: "Rank", align: "right", render: (r) => <strong className="font-mono">#{r.rank}</strong> },
                {
                  key: "team",
                  header: "Team",
                  render: (r) => (
                    <span className="inline-flex flex-col gap-0.5">
                      <span className="font-semibold">{r.teamName}</span>
                      {Array.isArray(r.handles) && r.handles.length > 0 ? (
                        <code className="font-mono text-[11px] text-muted">{r.handles.join(", ")}</code>
                      ) : null}
                    </span>
                  ),
                },
                {
                  key: "matched",
                  header: "Matched",
                  align: "right",
                  render: (r) => (
                    <span className="font-mono tabular-nums">
                      {r.matchedMembers} / {r.memberCount}
                    </span>
                  ),
                },
                { key: "points", header: "Points", align: "right", render: (r) => <strong className="font-mono tabular-nums">{r.points}</strong> },
                { key: "penalty", header: "Penalty", align: "right", render: (r) => <span className="font-mono tabular-nums">{r.penalty}</span> },
                {
                  key: "status",
                  header: "Match",
                  render: (r) =>
                    r.registered || r.teamId ? (
                      <Badge tone="success">NCC team</Badge>
                    ) : (
                      <Badge tone="neutral">external</Badge>
                    ),
                },
              ]}
            />
          ) : (
            <ResponsiveTable
              caption="Participant standings"
              rows={rows}
              rowKey={(r) => `${r.userId ?? "ext"}-${r.handle}-${r.rank}`}
              empty="Fetch standings from Codeforces to preview rows."
              columns={[
                { key: "rank", header: "Rank", align: "right", render: (r) => <strong className="font-mono">#{r.rank}</strong> },
                {
                  key: "name",
                  header: "Student",
                  render: (r) => (
                    <span className="font-semibold">{r.registered ? r.name : r.handle}</span>
                  ),
                },
                { key: "handle", header: "Codeforces Handle", render: (r) => <code className="font-mono text-xs">{r.handle}</code> },
                { key: "points", header: "Points", align: "right", render: (r) => <strong className="font-mono tabular-nums">{r.points}</strong> },
                { key: "penalty", header: "Penalty", align: "right", render: (r) => <span className="font-mono tabular-nums">{r.penalty}</span> },
                {
                  key: "status",
                  header: "Match",
                  render: (r) =>
                    r.registered ? (
                      <Badge tone="success">matched</Badge>
                    ) : (
                      <Badge tone="neutral">external</Badge>
                    ),
                },
              ]}
            />
          )}

          <Modal
            open={confirmPublish}
            onClose={() => setConfirmPublish(false)}
            title={`Publish results for ${contest.title}?`}
            description="Once published, results are visible to all students and locked from overwrite."
            footer={
              <>
                <Button variant="outline" onClick={() => setConfirmPublish(false)}>
                  Cancel
                </Button>
                <Button
                  onClick={async () => {
                    await publishContestResults(contest.id);
                    setConfirmPublish(false);
                  }}
                >
                  Confirm publish
                </Button>
              </>
            }
          />
        </>
      ) : null}
    </PlatformShell>
  );
}
