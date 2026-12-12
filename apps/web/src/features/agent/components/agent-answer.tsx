"use client";
import * as React from "react";
import { Copy, RefreshCw } from "lucide-react";
import type { RetrievalWireOverlap } from "@repo/contracts";
import { agentEvidenceConflicts, extractAnswerLinks } from "@repo/contracts";
import { JSONUIProvider, Renderer } from "@json-render/react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useSurfaceTranslations } from "@/lib/translations";
import { evidenceHasBlock, type AgentEvidence } from "../evidence";
import { answerDisplayText, extractSources } from "../model";
import { agentAnswerRegistry } from "../generative/registry";
import { agentAnswerSpec, agentSafetySpec } from "../generative/spec";
import { AgentConflicts } from "./agent-conflicts";
import { AgentDocumentViewerProvider } from "../agent-document-viewer";
import { AgentFollowUps } from "./agent-follow-ups";
import { AgentGroundingBanner } from "./agent-grounding-banner";
import { AgentMarkdown } from "./agent-markdown";
import { AgentSources } from "./agent-sources";
import { AgentWithheldNotice } from "./agent-withheld-notice";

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
  // The spec is a deterministic projection of the answer and its validated
  // evidence: the model never authors layout, and a spec that fails either
  // validator falls back to the prose exactly as streamed - except a blocked
  // answer, whose body the fallback withholds below instead of resurrecting.
  const spec = React.useMemo(
    () =>
      agentAnswerSpec({
        text,
        evidence,
        links: extractAnswerLinks(text),
        conflicts: agentEvidenceConflicts(overlaps),
        streaming: busy && isLast,
      }),
    [text, evidence, overlaps, busy, isLast],
  );
  // A rejected full spec must not hide a warning, an interaction level or a
  // register status: the safety blocks are re-validated on their own.
  const safetySpec = React.useMemo(() => agentSafetySpec(evidence), [evidence]);
  // A blocked answer is withheld, not annotated: neither the spec path nor
  // the prose fallback may show its body, and there is nothing to copy.
  const blocked = evidenceHasBlock(evidence);

  if (!text.trim()) return null;

  const copyAnswer = async (): Promise<void> => {
    if (blocked) return;
    try {
      await navigator.clipboard.writeText(answerDisplayText(text));
      toast.success(t("answerCopied"));
    } catch {
      toast.error(t("copyFailed"));
    }
  };

  return (
    <AgentDocumentViewerProvider documents={evidence?.documents ?? []}>
      {spec ? (
        <JSONUIProvider registry={agentAnswerRegistry}>
          <Renderer spec={spec} registry={agentAnswerRegistry} />
        </JSONUIProvider>
      ) : (
        <>
          {safetySpec ? (
            <JSONUIProvider registry={agentAnswerRegistry}>
              <Renderer spec={safetySpec} registry={agentAnswerRegistry} />
            </JSONUIProvider>
          ) : evidence ? (
            <AgentGroundingBanner evidence={evidence} />
          ) : null}
          {blocked ? (
            // The safety spec already carries the withheld placeholder; only
            // a rejected safety spec needs the fallback one. The streamed
            // prose, its extracted sources and the standing note stay hidden.
            safetySpec ? null : (
              <AgentWithheldNotice />
            )
          ) : (
            <>
              <AgentMarkdown text={text} streaming={busy && isLast} />
              {/* The evidence panel already lists its measured overlaps; use the wire
                  overlaps only when a turn has no evidence panel. */}
              {evidence ? null : <AgentConflicts overlaps={overlaps} />}
              <AgentSources
                documents={evidence?.documents ?? []}
                conflicts={evidence?.conflicts ?? []}
                sources={sources}
                graphBuildId={evidence?.graphBuildId ?? null}
                thesaurusEdition={evidence?.thesaurusEdition ?? null}
              />
              <p className="mt-4 text-xs leading-5 text-muted-foreground">
                {t("patientContextNote")}
              </p>
            </>
          )}
        </>
      )}
      <div className="mt-4 flex items-center gap-1 text-muted-foreground">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 rounded-lg"
          aria-label={t("copyAnswer")}
          disabled={blocked}
          onClick={() => void copyAnswer()}
        >
          <Copy className="size-4" aria-hidden />
        </Button>
        {/* Retry re-sends the newest question, so it only belongs to the
            answer that question produced. */}
        {isLast ? (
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
        ) : null}
      </div>
      {isLast && !busy ? <AgentFollowUps onAsk={onAsk} /> : null}
    </AgentDocumentViewerProvider>
  );
}
