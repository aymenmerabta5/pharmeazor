import * as React from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { useResolveClassNames } from "uniwind";
import type { AgentEvidenceRelation } from "@repo/contracts";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { runningTraceCall, trailingReasoning, type AgentTraceStep } from "../model";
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
  trace,
  relations,
  streaming,
  t,
}: {
  trace: readonly AgentTraceStep[];
  relations?: readonly AgentEvidenceRelation[];
  streaming: boolean;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element | null {
  const [expanded, setExpanded] = React.useState<boolean | null>(null);
  const indicatorColor = useResolveClassNames("text-primary").color;
  const open = expanded ?? streaming;

  if (trace.length === 0) return null;

  const running = runningTraceCall(trace);
  const reasoning = trailingReasoning(trace);
  // A failed step is part of what happened, so the folded header says so
  // instead of claiming a clean finish.
  const failed = trace.some((step) => step.type === "call" && step.state === "failed");
  const headline = streaming
    ? running?.label || (reasoning ? t("traceThinking") : t("traceWorking"))
    : t("traceTitle");

  return (
    <View className="mb-3">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setExpanded(!open)}
        className="min-h-11 flex-row items-center gap-2 rounded-lg border border-border/70 bg-card/60 px-3 py-2 active:bg-accent/25"
      >
        <View
          className={cn(
            "size-5 items-center justify-center rounded-full border",
            streaming
              ? "border-primary/30 bg-primary/10"
              : failed
                ? "border-destructive/30 bg-destructive/10"
                : "border-border bg-muted",
          )}
        >
          {streaming ? (
            <ActivityIndicator size="small" color={indicatorColor} />
          ) : failed ? (
            <Text aria-hidden className="text-[10px] font-bold leading-none text-destructive">
              !
            </Text>
          ) : (
            <Text aria-hidden className="text-[10px] leading-none text-muted-foreground">
              ✓
            </Text>
          )}
        </View>
        <Text
          numberOfLines={1}
          className="flex-1 text-[13px] font-medium leading-5 text-foreground/85"
        >
          {headline}
        </Text>
        <Text className="text-[11px] leading-4 text-muted-foreground">
          {trace.length === 1 ? t("traceStepOne") : t("traceSteps", { count: trace.length })}
        </Text>
        <Text aria-hidden className="text-[11px] leading-4 text-muted-foreground">
          {open ? "▴" : "▾"}
        </Text>
      </Pressable>
      {open ? (
        <View className="mt-3">
          {trace.map((step, index) => (
            <AgentTraceStepRow key={step.id} step={step} last={index === trace.length - 1} t={t} />
          ))}
          <AgentTraceRelations relations={relations ?? []} t={t} />
        </View>
      ) : null}
    </View>
  );
}
