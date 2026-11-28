"use client";
import { Check, Loader2, TriangleAlert } from "lucide-react";
import { useSurfaceTranslations } from "@/lib/translations";
import { cn } from "@/lib/utils";
import { isRunningCall, isStoppedCall, type AgentTraceEntry } from "../model";
import { AgentTraceCallBody } from "./agent-trace-call";
import { AgentTraceTag } from "./agent-trace-tag";

/** One step of the timeline: the rail, its state marker, and the step's own body. */
export function AgentTraceStepRow({
  entry,
  last,
}: {
  entry: AgentTraceEntry;
  last: boolean;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  const running = entry.type === "call" && isRunningCall(entry.state);
  const stopped = entry.type === "call" && isStoppedCall(entry.state);

  return (
    <li className="flex gap-3">
      <span aria-hidden className="flex w-4 shrink-0 flex-col items-center">
        <span
          className={cn(
            "mt-0.5 flex size-[18px] items-center justify-center rounded-full border bg-card",
            running ? "border-primary/30" : stopped ? "border-destructive/30" : "border-border",
          )}
        >
          {running ? (
            <Loader2 className="size-3 animate-spin text-primary motion-reduce:animate-none" />
          ) : stopped ? (
            <TriangleAlert className="size-3 text-destructive" />
          ) : (
            <Check className="size-3 text-muted-foreground" strokeWidth={2.6} />
          )}
        </span>
        {last ? null : <span className="w-px flex-1 bg-border/70" />}
      </span>
      <div className={cn("min-w-0 flex-1", last ? "pb-0" : "pb-4")}>
        {entry.type === "reasoning" ? (
          <>
            <AgentTraceTag>{t("traceReasoning")}</AgentTraceTag>
            <p
              dir="auto"
              className="mt-1 whitespace-pre-wrap break-words text-[0.8125rem] leading-6 text-muted-foreground"
            >
              {entry.text}
            </p>
          </>
        ) : (
          <AgentTraceCallBody call={entry} />
        )}
      </div>
    </li>
  );
}
