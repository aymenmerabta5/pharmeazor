"use client";
import type * as React from "react";
import { ShieldAlert } from "lucide-react";
import { useSurfaceLocale } from "@/lib/translations";
import { answerWithheldCopy } from "../answer-withheld-copy";

/**
 * The placeholder that stands where a blocked answer body would have been.
 *
 * The shared builder emits it next to the grounding alert and no section at
 * all, so there is no answer text to read or copy - only the statement that
 * the answer was withheld. The concrete defect stays in the alert.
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
