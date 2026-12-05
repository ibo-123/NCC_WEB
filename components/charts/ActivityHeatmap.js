"use client";

import { useState } from "react";
import { Skeleton } from "@/components/ui/Skeleton.js";

const HEAT_VARS = [
  "var(--heat-0)",
  "var(--heat-1)",
  "var(--heat-2)",
  "var(--heat-3)",
  "var(--heat-4)",
];

/**
 * 18-week qualifying activity heatmap using --heat-0..4 tokens,
 * styled after the reference heatmap with top-right Low-High ramp and interactive cell inspection.
 */
export function ActivityHeatmap({
  cells = [],
  caption = "Each cell is a campus day. Filled cells have qualifying activity recorded.",
  loading = false,
}) {
  const [selected, setSelected] = useState(null);
  const hasCells = Array.isArray(cells) && cells.length > 0;
  const activeCount = hasCells ? cells.filter((c) => Number(c.count) > 0).length : 0;

  if (loading && !hasCells) {
    return (
      <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading activity heatmap">
        <div className="flex items-center justify-between gap-2">
          <Skeleton className="h-3 w-48" />
          <Skeleton className="h-3 w-24" />
        </div>
        <div className="grid w-max grid-flow-col grid-rows-7 gap-1">
          {Array.from({ length: 126 }).map((_, i) => (
            <Skeleton key={i} className="size-3.5 rounded-[2px]" />
          ))}
        </div>
        <Skeleton className="h-3 w-64" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        {selected ? (
          <span className="font-mono text-fg tabular-nums ncc-fade-up">
            {selected.date} · {selected.count} {selected.count === 1 ? "activity" : "activities"}
          </span>
        ) : (
          <span>
            {hasCells
              ? `${activeCount} active day${activeCount === 1 ? "" : "s"} in window · hover a tile`
              : "No qualifying days yet"}
          </span>
        )}
        <div className="flex items-center gap-1.5">
          <span>Low</span>
          {[0, 1, 2, 3, 4].map((lvl) => (
            <span
              key={lvl}
              aria-hidden="true"
              className="block size-3 rounded-[2px]"
              style={{ background: HEAT_VARS[lvl] }}
            />
          ))}
          <span>High</span>
        </div>
      </div>

      <div className={`overflow-x-auto pb-1 ${loading ? "opacity-70 ncc-soft-pulse" : ""}`}>
        {hasCells ? (
          <div
            className="grid w-max grid-flow-col grid-rows-7 gap-1 ncc-heat-in"
            role="img"
            aria-label="Daily qualifying activity heatmap. Older days are on the left."
          >
            {cells.map((cell, i) => {
              const isSelected = selected?.date === cell.date;
              const level = Math.max(0, Math.min(4, cell.level ?? 0));
              return (
                <button
                  key={cell.date ?? i}
                  type="button"
                  onMouseEnter={() => setSelected(cell)}
                  onFocus={() => setSelected(cell)}
                  onClick={() => setSelected(cell)}
                  aria-label={`${cell.date}: ${cell.count} qualifying ${cell.count === 1 ? "event" : "events"}`}
                  className={`block size-3.5 cursor-pointer rounded-[2px] border border-transparent p-0 transition-transform duration-100 hover:scale-110 focus-visible:ring-1 focus-visible:ring-focus${level >= 3 ? " cf-streak-glow" : ""}`}
                  style={{
                    background: HEAT_VARS[level],
                    borderColor: isSelected ? "var(--text)" : "transparent",
                  }}
                />
              );
            })}
          </div>
        ) : (
          <div className="rounded-[3px] border border-dashed border-border bg-sunken px-4 py-8 text-center text-sm text-muted">
            Sync Codeforces or attend a lecture to start filling this grid.
          </div>
        )}
      </div>

      <p className="m-0 text-xs text-muted">{caption}</p>
    </div>
  );
}
