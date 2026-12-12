"use client";
import type * as React from "react";
import { ShieldAlert } from "lucide-react";
import { useSurfaceLocale } from "@/lib/translations";
import { answerWithheldCopy } from "../answer-withheld-copy";

/**
 * The prose-fallback placeholder for a blocked answer.
 *
 * The fallback path shows this instead of the streamed Markdown whenever the
 * evidence carries a grounding block, so a rejected spec can never resurrect
 * the answer body the spec path withholds. It renders only when the safety
 * spec - which already carries this placeholder - did not.
 */
export function AgentWithheldNotice(): React.JSX.Element {
  const locale = useSurfaceLocale();
  return (
    <div className="flex items-start gap-2.5 rounded-lg border border-dashed border-muted-foreground/40 px-3.5 py-3 text-xs leading-5 text-muted-foreground">
      <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p dir="auto">{answerWithheldCopy(locale)}</p>
    </div>
  );
}
