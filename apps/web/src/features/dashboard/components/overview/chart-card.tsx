import type * as React from "react";
import { cn } from "@/lib/utils";

/** A titled surface shared by every chart in the overview. */
export function ChartCard({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}): React.JSX.Element {
  return (
    <section
      className={cn("min-w-0 overflow-hidden rounded-lg border bg-card shadow-surface", className)}
      aria-label={title}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b px-6 py-4">
        <div className="min-w-0 space-y-1">
          <h2 className="text-base font-semibold tracking-tight">{title}</h2>
          {description ? (
            <p className="max-w-[60ch] text-sm leading-6 text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {actions}
      </div>
      <div className="p-4 sm:p-6">{children}</div>
    </section>
  );
}
