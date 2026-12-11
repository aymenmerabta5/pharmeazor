"use client";
import type * as React from "react";
import { Plus } from "lucide-react";
import type { RetrievalWireOverlap } from "@repo/contracts";
import type { AgentEvidence } from "../evidence";
import type { AgentTraceEntry } from "../model";
import { AgentAnswer } from "./agent-answer";
import { AgentTrace } from "./agent-trace";

/**
 * One assistant turn: the avatar gutter, what the turn did, then the answer.
 *
 * The trace and the answer share one gutter so the reasoning reads as part of
 * the same reply, not as a separate card floating above it.
 */
export function AgentTurn({
  text,
  trace,
  evidence,
  overlaps,
  streaming,
  isLast,
  busy,
  onAsk,
  onRetry,
}: {
  text: string;
  trace: readonly AgentTraceEntry[];
  evidence: AgentEvidence | null;
  overlaps: readonly RetrievalWireOverlap[];
  streaming: boolean;
  isLast: boolean;
  busy: boolean;
  onAsk(question: string): void;
  onRetry(): void;
}): React.JSX.Element {
  return (
    <div className="flex gap-3 sm:gap-4">
      <span
        aria-hidden
        className="mt-1 hidden size-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground sm:flex"
      >
        <Plus className="size-4" strokeWidth={2.4} />
      </span>
      <div className="min-w-0 flex-1">
        <AgentTrace entries={trace} relations={evidence?.relations ?? []} streaming={streaming} />
        <AgentAnswer
          text={text}
          evidence={evidence}
          overlaps={overlaps}
          isLast={isLast}
          busy={busy}
          onAsk={onAsk}
          onRetry={onRetry}
        />
      </div>
    </div>
  );
}
