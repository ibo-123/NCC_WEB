"use client";

import { useState } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { PlatformShell } from "@/components/layout/PlatformShell.js";
import { PageHeader } from "@/components/layout/AppShell.js";
import { Badge } from "@/components/ui/Badge.js";
import { Button } from "@/components/ui/Button.js";
import { Callout } from "@/components/ui/Callout.js";
import { ResponsiveTable } from "@/components/ui/ResponsiveTable.js";
import { StarRating } from "@/components/ui/StarRating.js";
import { usePlatform } from "@/components/providers/PlatformProvider.js";
import { formatShortDate, statusToTone } from "@/lib/status.js";

export default function AdminRatingPage() {
  const { store, recalculateRatings } = usePlatform();
  const [running, setRunning] = useState(false);

  const rows = store.users
    .filter((u) => u.role === "student")
    .map((u) => {
      const latest = (store.ratingHistory[u.id] ?? [])[0] ?? null;
      return { ...u, latest };
    });

  async function handleRecalculate() {
    setRunning(true);
    try {
      await recalculateRatings();
    } finally {
      setRunning(false);
    }
  }

  return (
    <PlatformShell
      mode="admin"
      breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "Rating Overview" }]}
    >
      <PageHeader
        title="Cohort Ratings"
        description="Student ratings on the 1.00–5.00 scale from the v1 campus formula."
        actions={
          <Button onClick={handleRecalculate} loading={running}>
            <RefreshCw aria-hidden="true" size={15} />
            Recalculate
          </Button>
        }
      />

      <Callout tone="info" title="Formula v1-40-40-20">
        Problems 40% + Contests 40% + Attendance 20%, each mapped to 1–5. Missing components are
        skipped and weights renormalize — one available component is enough to rate a student.
      </Callout>

      <ResponsiveTable
        caption="Stored student ratings"
        rows={rows}
        columns={[
          {
            key: "name",
            header: "Student",
            render: (u) => (
              <Link href={`/admin/users/${u.id}`} className="font-semibold text-fg hover:text-primary">
                {u.name}
              </Link>
            ),
          },
          {
            key: "status",
            header: "Standing",
            render: (u) => <Badge tone={statusToTone(u.status)}>{u.status}</Badge>,
          },
          {
            key: "rating",
            header: "Rating",
            align: "right",
            render: (u) => (
              <div className="inline-flex items-center gap-2">
                <strong className="font-mono tabular-nums">
                  {u.rating !== null && u.rating !== undefined ? u.rating.toFixed(2) : "—"}
                </strong>
                {u.rating ? <StarRating value={u.rating} /> : null}
              </div>
            ),
          },
          {
            key: "delta",
            header: "Last Delta",
            align: "right",
            render: (u) => {
              const ch = u.latest?.change;
              if (ch === null || ch === undefined) return <span className="text-muted">—</span>;
              return (
                <span className={`font-mono font-semibold tabular-nums ${ch >= 0 ? "text-up" : "text-down"}`}>
                  {ch >= 0 ? "+" : ""}
                  {ch.toFixed(2)}
                </span>
              );
            },
          },
          {
            key: "computedAt",
            header: "Last Snapshot",
            render: (u) => (
              <span className="text-xs text-muted tabular-nums">
                {u.latest ? formatShortDate(u.latest.computedAt) : "—"}
              </span>
            ),
          },
        ]}
      />
    </PlatformShell>
  );
}
