"use client";
import type * as React from "react";

/**
 * The answer composition root.
 *
 * Spacing lives here, not in each block, so the reading order is the only
 * thing the spec decides.
 */
export function AgentAnswerStack({ children }: { children?: React.ReactNode }): React.JSX.Element {
  return <div className="space-y-4">{children}</div>;
}
