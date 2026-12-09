"use client";
import type * as React from "react";
import type { AgentEvidenceConflict } from "@repo/contracts";
import { useSurfaceTranslations } from "@/lib/translations";
import { AgentSourceConflicts } from "../components/agent-source-conflicts";

/**
 * The measured overlaps behind one answer, as its own block.
 *
 * The application classified each overlap before the model saw it, so the
 * banner names the rule that decided it instead of asking the reader to
 * adjudicate a bare disagreement.
 */
export function AgentSourceConflictList({
  props,
}: {
  props: { conflicts: readonly AgentEvidenceConflict[] };
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  return <AgentSourceConflicts conflicts={props.conflicts} t={t} />;
}
