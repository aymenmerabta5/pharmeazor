import type * as React from "react";
import { cn } from "@/lib/utils";

/** One headline number with its label and an optional supporting line. */
export function StatTile({
  label,
  value,
  hint,
  className,
}: {
  label: string;
  value: string;
  hint?: string;
  className?: string;
}): React.JSX.Element {
  return (
    <div className={cn("min-w-0 rounded-lg border bg-card p-5 shadow-surface", className)}>
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-2 truncate text-2xl font-semibold tabular-nums tracking-tight">{value}</p>
      {hint ? <p className="mt-1 text-xs leading-5 text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
