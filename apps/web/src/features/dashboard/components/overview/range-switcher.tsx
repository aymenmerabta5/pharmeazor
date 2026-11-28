"use client";

import type * as React from "react";
import type { AdminOverviewDays } from "@repo/contracts";
import { cn } from "@/lib/utils";
import { OVERVIEW_RANGES } from "../../model";

/** Segmented period control. The selected range drives every panel below it. */
export function RangeSwitcher({
  value,
  onChange,
  label,
  rangeLabels,
}: {
  value: AdminOverviewDays;
  onChange: (days: AdminOverviewDays) => void;
  label: string;
  rangeLabels: Readonly<Record<AdminOverviewDays, string>>;
}): React.JSX.Element {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex items-center gap-1 rounded-lg border bg-muted p-1"
    >
      {OVERVIEW_RANGES.map((days) => {
        const selected = days === value;
        return (
          <button
            key={days}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(days)}
            className={cn(
              "inline-flex min-h-8 items-center rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              selected
                ? "bg-card text-foreground shadow-control"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {rangeLabels[days]}
          </button>
        );
      })}
    </div>
  );
}
