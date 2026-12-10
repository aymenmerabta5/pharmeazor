"use client";
import * as React from "react";
import { useSurfaceTranslations, type SurfaceTranslate } from "@/lib/translations";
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
export function AgentTraceCallBody({ call }: { call: AgentTraceCall }): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  return (
    <>
      <div className="flex min-w-0 items-baseline gap-2">
        <AgentTraceTag>{t(KIND_KEYS[call.kind])}</AgentTraceTag>
        {call.label ? (
          <span className="min-w-0 truncate text-[0.8125rem] font-medium leading-5 text-foreground/85">
            {call.label}
          </span>
        ) : null}
        {isStoppedCall(call.state) ? (
          <span className="shrink-0 text-[0.6875rem] leading-4 text-destructive">
            {call.state === "failed" ? t("traceFailed") : t("traceStopped")}
          </span>
        ) : null}
      </div>
      {call.details.length > 0 ? (
        <p className="mt-0.5 break-words text-xs leading-5 text-muted-foreground">
          {call.details.map((detail, index) => (
            <React.Fragment key={`${detail.kind}-${index}`}>
              {index > 0 ? <span aria-hidden> · </span> : null}
              {renderDetail(detail, t)}
            </React.Fragment>
          ))}
        </p>
      ) : null}
      {call.error ? (
        <p className="mt-1 break-words text-xs leading-5 text-destructive">{call.error}</p>
      ) : null}
    </>
  );
}

function renderDetail(detail: AgentCallDetail, t: SurfaceTranslate<"agent">): React.ReactNode {
  if (detail.kind === "query") {
    return <span dir="auto">“{detail.text}”</span>;
  }
  if (detail.kind === "duration") {
    return <span>{t("traceElapsed", { value: detail.ms })}</span>;
  }
  if (detail.kind === "status") {
    const key =
      detail.label === "graph"
        ? "traceGraphStatus"
        : detail.label === "rerank"
          ? "traceRerankStatus"
          : "traceVerdict";
    return <span>{t(key, { value: detail.value })}</span>;
  }
  return <span>{t(countKey(detail.noun, detail.value), { count: detail.value })}</span>;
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
