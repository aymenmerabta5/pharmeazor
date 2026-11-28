import type * as React from "react";

/** Shared Recharts styling so every panel reads as one surface. */
export const CHART_TOOLTIP_STYLE: React.CSSProperties = {
  borderRadius: 8,
  border: "1px solid var(--border)",
  background: "var(--popover)",
  color: "var(--popover-foreground)",
  fontSize: 12,
  lineHeight: 1.5,
};

export const CHART_AXIS_TICK = { fill: "var(--muted-foreground)", fontSize: 11 } as const;
