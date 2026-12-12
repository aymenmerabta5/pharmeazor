"use client";
import type * as React from "react";
import type { RetrievalWireOverlap } from "@repo/contracts";
import type { AgentEvidence } from "../evidence";
import type { AgentTraceEntry } from "../model";
import { AgentAnswer } from "./agent-answer";
import { AgentBrandMark } from "./agent-brand-mark";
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
      <span className="mt-1 hidden shrink-0 sm:block">
        <AgentBrandMark className="size-9 rounded-full" />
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
