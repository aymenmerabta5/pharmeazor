"use client";
import type * as React from "react";
import type { AgentUiSectionKey } from "@repo/contracts";
import { useSurfaceTranslations } from "@/lib/translations";
import { AgentMarkdown } from "../components/agent-markdown";

const HEADING_KEYS = {
  answer: "sectionAnswer",
  explanation: "sectionExplanation",
  limits: "sectionLimits",
  sources: "sources",
  body: null,
} as const;

/**
 * One imposed answer part.
 *
 * The heading comes from the surface's catalog, not from the model's label, so
 * the four parts read the same in every answer and every language. The body is
 * Markdown data; it is never interpreted as layout.
 */
export function AgentAnswerSection({
  props,
}: {
  props: { section: AgentUiSectionKey; body: string; streaming: boolean };
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  const heading = HEADING_KEYS[props.section];
  return (
    <section>
      {heading ? (
        <h3 className="mb-1.5 text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {t(heading)}
        </h3>
      ) : null}
      <AgentMarkdown text={props.body} streaming={props.streaming} />
    </section>
  );
}
