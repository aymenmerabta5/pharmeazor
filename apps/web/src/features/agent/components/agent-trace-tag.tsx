"use client";
import type * as React from "react";

/** The small uppercase label that names what a trace step is. */
export function AgentTraceTag({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <span className="shrink-0 text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground/80">
      {children}
    </span>
  );
}
