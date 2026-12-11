"use client";
import * as React from "react";
import { Check, ChevronDown, TriangleAlert } from "lucide-react";
import type { AgentEvidenceRelation } from "@repo/contracts";
import { useSurfaceTranslations } from "@/lib/translations";
import { cn } from "@/lib/utils";
import { runningTraceCall, trailingReasoning, type AgentTraceEntry } from "../model";
import { AgentTraceRelations } from "./agent-trace-relations";
import { AgentTraceStepRow } from "./agent-trace-step";

/**
 * The model's reasoning and the calls the harness made, above the answer.
 *
 * A turn can think, call a tool, think again, and only then answer, so the
 * trace keeps the order the turn produced. It follows the turn live while it
 * runs, then folds to one line; a reader who opened it keeps it open.
 *
 * Only what Eve actually sent is shown: a provider that hides its reasoning
 * leaves an activity list, never an invented "thinking" block.
 */
export function AgentTrace({
  entries,
  relations,
  streaming,
}: {
  entries: readonly AgentTraceEntry[];
  relations?: readonly AgentEvidenceRelation[];
  streaming: boolean;
}): React.JSX.Element | null {
  const t = useSurfaceTranslations("agent");
  const [expanded, setExpanded] = React.useState<boolean | null>(null);
  const panelId = React.useId();
  const open = expanded ?? streaming;

  if (entries.length === 0) return null;

  const running = runningTraceCall(entries);
  const reasoning = trailingReasoning(entries);
  // A failed step is part of what happened, so the folded header says so
  // instead of claiming a clean finish.
  const failed = entries.some((entry) => entry.type === "call" && entry.state === "failed");
  const headline = streaming
    ? running?.label || (reasoning ? t("traceThinking") : t("traceWorking"))
    : t("traceTitle");

  return (
    <section className="mb-5" aria-label={t("traceLabel")}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setExpanded(!open)}
        className="flex min-h-11 w-full items-center gap-2.5 rounded-lg border border-border/70 bg-card/60 px-3 py-2 text-start transition-[border-color,background-color] duration-150 hover:border-primary/25 hover:bg-accent/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        <span
          aria-hidden
          className={cn(
            "flex size-5 shrink-0 items-center justify-center rounded-full border",
            streaming
              ? "border-primary/30 bg-primary/10"
              : failed
                ? "border-destructive/30 bg-destructive/10"
                : "border-border bg-muted",
          )}
        >
          {streaming ? (
            <span className="size-1.5 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />
          ) : failed ? (
            <TriangleAlert className="size-3 text-destructive" />
          ) : (
            <Check className="size-3 text-muted-foreground" strokeWidth={2.6} />
          )}
        </span>
        <span className="min-w-0 flex-1 truncate text-[0.8125rem] font-medium leading-5 text-foreground/85">
          {headline}
        </span>
        <span className="shrink-0 text-[0.6875rem] leading-4 text-muted-foreground">
          {entries.length === 1 ? t("traceStepOne") : t("traceSteps", { count: entries.length })}
        </span>
        <ChevronDown
          aria-hidden
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none",
            open && "rotate-180",
          )}
        />
      </button>
      <div id={panelId} hidden={!open}>
        <ol className="mt-3">
          {entries.map((entry, index) => (
            <AgentTraceStepRow key={entry.id} entry={entry} last={index === entries.length - 1} />
          ))}
        </ol>
        <AgentTraceRelations relations={relations ?? []} />
      </div>
    </section>
  );
}
