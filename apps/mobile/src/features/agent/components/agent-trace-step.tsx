import { ActivityIndicator, View } from "react-native";
import { useResolveClassNames } from "uniwind";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { isRunningCall, isStoppedCall, type AgentTraceStep } from "../model";
import { AgentTraceCallBody } from "./agent-trace-call";
import { AgentTraceTag } from "./agent-trace-tag";

/** One step of the timeline: the rail, its state marker, and the step's own body. */
export function AgentTraceStepRow({
  step,
  last,
  t,
}: {
  step: AgentTraceStep;
  last: boolean;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element {
  const running = step.type === "call" && isRunningCall(step.state);
  const stopped = step.type === "call" && isStoppedCall(step.state);
  const indicatorColor = useResolveClassNames("text-primary").color;

  return (
    <View className="flex-row gap-3">
      <View className="w-4 items-center">
        <View
          className={cn(
            "mt-0.5 size-[18px] items-center justify-center rounded-full border bg-card",
            running ? "border-primary/30" : stopped ? "border-destructive/30" : "border-border",
          )}
        >
          {running ? (
            <ActivityIndicator size="small" color={indicatorColor} />
          ) : stopped ? (
            <Text aria-hidden className="text-[10px] font-bold leading-none text-destructive">
              !
            </Text>
          ) : (
            <Text aria-hidden className="text-[9px] leading-none text-muted-foreground">
              ✓
            </Text>
          )}
        </View>
        {last ? null : <View className="w-px flex-1 bg-border" />}
      </View>
      <View className={cn("flex-1", last ? "" : "pb-3")}>
        {step.type === "reasoning" ? (
          <>
            <AgentTraceTag>{t("traceReasoning")}</AgentTraceTag>
            <Text className="mt-1 text-[13px] leading-5 text-muted-foreground">{step.text}</Text>
          </>
        ) : (
          <AgentTraceCallBody call={step} t={t} />
        )}
      </View>
    </View>
  );
}
