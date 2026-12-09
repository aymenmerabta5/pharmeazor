"use client";
import type * as React from "react";
import { Copy, RefreshCw, ThumbsUp } from "lucide-react";
import type { RetrievalWireOverlap } from "@repo/contracts";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useSurfaceTranslations } from "@/lib/translations";
import type { AgentEvidence } from "../evidence";
import { answerDisplayText, extractSources } from "../model";
import { AgentConflicts } from "./agent-conflicts";
import { AgentFollowUps } from "./agent-follow-ups";
import { AgentGroundingBanner } from "./agent-grounding-banner";
import { AgentMarkdown } from "./agent-markdown";
import { AgentSources } from "./agent-sources";

export function AgentAnswer({
  text,
  evidence,
  overlaps,
  isLast,
  busy,
  onAsk,
  onRetry,
}: {
  text: string;
  evidence: AgentEvidence | null;
  overlaps: readonly RetrievalWireOverlap[];
  isLast: boolean;
  busy: boolean;
  onAsk(question: string): void;
  onRetry(): void;
}): React.JSX.Element | null {
  const t = useSurfaceTranslations("agent");
  const sources = extractSources(text);
  if (!text.trim()) return null;

  const copyAnswer = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(answerDisplayText(text));
      toast.success(t("answerCopied"));
    } catch {
      toast.error(t("copyFailed"));
    }
  };

  return (
    <>
      {evidence ? <AgentGroundingBanner evidence={evidence} /> : null}
      <AgentMarkdown text={text} streaming={busy && isLast} />
      {/* The evidence panel already lists its measured overlaps; use the wire
          overlaps only when a turn has no evidence panel. */}
      {evidence ? null : <AgentConflicts overlaps={overlaps} />}
      <AgentSources
        documents={evidence?.documents ?? []}
        conflicts={evidence?.conflicts ?? []}
        sources={sources}
      />
      <p className="mt-4 text-xs leading-5 text-muted-foreground">{t("patientContextNote")}</p>
      <div className="mt-4 flex items-center gap-1 text-muted-foreground">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 rounded-lg"
          aria-label={t("copyAnswer")}
          onClick={() => void copyAnswer()}
        >
          <Copy className="size-4" aria-hidden />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 rounded-lg"
          aria-label={t("markHelpful")}
          onClick={() => toast.success(t("feedbackThanks"))}
        >
          <ThumbsUp className="size-4" aria-hidden />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 rounded-lg"
          aria-label={t("retryAnswer")}
          disabled={busy}
          onClick={onRetry}
        >
          <RefreshCw className="size-4" aria-hidden />
        </Button>
      </div>
      {isLast && !busy ? <AgentFollowUps onAsk={onAsk} busy={busy} /> : null}
    </>
  );
}
