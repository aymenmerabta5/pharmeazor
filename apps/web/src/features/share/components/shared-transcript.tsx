"use client";
import * as React from "react";
import { Leaf } from "lucide-react";
import { answerWithheldCopy } from "@/features/agent/answer-withheld-copy";
import { useSurfaceLocale, useSurfaceTranslations } from "@/lib/translations";
import type { SharedConversation } from "../model";

/** The immutable snapshot. No tools, files, reasoning, or owner metadata. */
export function SharedTranscript({
  conversation,
}: {
  conversation: SharedConversation;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  const locale = useSurfaceLocale();
  return (
    <ol className="flex flex-col gap-8" aria-label={t("conversationLabel")}>
      {conversation.transcript.map((entry, index) =>
        entry.role === "user" ? (
          <li key={index} className="ms-auto max-w-[85%] rounded-2xl bg-muted px-4 py-3">
            <p className="whitespace-pre-wrap break-words text-[0.9375rem] leading-7">
              <span className="sr-only">{t("you")}: </span>
              {entry.text}
            </p>
          </li>
        ) : (
          <li key={index} className="max-w-full">
            <div className="mb-2 flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <span
                aria-hidden
                className="inline-flex size-6 items-center justify-center rounded-md bg-primary text-primary-foreground"
              >
                <Leaf className="size-3.5" strokeWidth={1.85} />
              </span>
              {t("pharmeazor")}
            </div>
            <p className="whitespace-pre-wrap break-words text-[0.95rem] leading-7 text-foreground/90">
              <span className="sr-only">{t("pharmeazor")}: </span>
              {entry.blocked === true ? answerWithheldCopy(locale) : entry.text}
            </p>
          </li>
        ),
      )}
    </ol>
  );
}
