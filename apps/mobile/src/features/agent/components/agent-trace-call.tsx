import { View } from "react-native";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";
import {
  isStoppedCall,
  type AgentCallCountNoun,
  type AgentCallDetail,
  type AgentCallKind,
  type AgentTraceCall,
} from "../model";
import { AgentTraceTag } from "./agent-trace-tag";

const KIND_KEYS: Readonly<Record<AgentCallKind, "traceTool" | "traceSkill" | "traceAgent">> = {
  tool: "traceTool",
  skill: "traceSkill",
  agent: "traceAgent",
};

/** A call's name, what it asked, and how much it returned. */
export function AgentTraceCallBody({
  call,
  t,
}: {
  call: AgentTraceCall;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element {
  const stopped = isStoppedCall(call.state);
  return (
    <>
      <View className="flex-row items-baseline gap-2">
        <AgentTraceTag>{t(KIND_KEYS[call.kind])}</AgentTraceTag>
        {call.label ? (
          <Text
            numberOfLines={1}
            className="flex-1 text-[13px] font-medium leading-5 text-foreground/85"
          >
            {call.label}
          </Text>
        ) : (
          <View className="flex-1" />
        )}
        {stopped ? (
          <Text className="text-[10px] leading-4 text-destructive">
            {call.state === "failed" ? t("traceFailed") : t("traceStopped")}
          </Text>
        ) : null}
      </View>
      {call.details.length > 0 ? (
        <Text className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
          {call.details.map((detail) => detailText(detail, t)).join(" · ")}
        </Text>
      ) : null}
      {call.error ? (
        <Text className="mt-1 text-[11px] leading-4 text-destructive">{call.error}</Text>
      ) : null}
    </>
  );
}

function detailText(detail: AgentCallDetail, t: NamespaceTranslate<"agent">): string {
  if (detail.kind === "query") return `“${detail.text}”`;
  if (detail.kind === "duration") return t("traceElapsed", { value: detail.ms });
  if (detail.kind === "status") {
    const key =
      detail.label === "graph"
        ? "traceGraphStatus"
        : detail.label === "rerank"
          ? "traceRerankStatus"
          : "traceVerdict";
    return t(key, { value: detail.value });
  }
  return t(countKey(detail.noun, detail.value), { count: detail.value });
}

function countKey(
  noun: AgentCallCountNoun,
  value: number,
):
  | "tracePassageOne"
  | "tracePassages"
  | "traceRowOne"
  | "traceRows"
  | "traceResultOne"
  | "traceResults"
  | "traceRelationOne"
  | "traceRelations" {
  if (noun === "passage") return value === 1 ? "tracePassageOne" : "tracePassages";
  if (noun === "row") return value === 1 ? "traceRowOne" : "traceRows";
  if (noun === "relation") return value === 1 ? "traceRelationOne" : "traceRelations";
  return value === 1 ? "traceResultOne" : "traceResults";
}
