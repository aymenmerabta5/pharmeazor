import * as React from "react";
import { View } from "react-native";
import { agentEvidenceConflicts, extractAnswerLinks } from "@repo/contracts";
import { JSONUIProvider, Renderer } from "@json-render/react-native";
import { Markdown } from "@/components/ui/markdown";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";
import { evidenceHasBlock } from "../evidence";
import { agentAnswerRegistry } from "../generative/registry";
import { agentAnswerSpec, agentSafetySpec } from "../generative/spec";
import { traceAuthorityOverlaps, type ChatMessage } from "../model";
import { AgentAnswerControls } from "./agent-answer-controls";
import { AgentConflicts } from "./agent-conflicts";
import { AgentFollowUps } from "./agent-follow-ups";
import { AgentGroundingBanner } from "./agent-grounding-banner";
import { AgentSources } from "./agent-sources";
import { AgentTrace } from "./agent-trace";
import { AgentWithheldNotice } from "./agent-withheld-notice";

/**
 * One assistant reply: its live trace, then the answer.
 *
 * The answer is a deterministic spec when the text and its validated evidence
 * compose into one; otherwise the prose is shown exactly as streamed. The trace
 * and the controls stay outside the renderer, so json-render only ever draws
 * answer content.
 */
export const AssistantBubble = React.memo(function AssistantBubble({
  message,
  streaming,
  isLast,
  busy,
  copied,
  copyFailed,
  onCopy,
  onRetry,
  onAsk,
  t,
}: {
  message: ChatMessage;
  streaming: boolean;
  isLast: boolean;
  busy: boolean;
  copied: boolean;
  copyFailed: boolean;
  onCopy(message: ChatMessage): Promise<void>;
  onRetry(): void;
  onAsk(question: string): void;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element {
  const overlaps = React.useMemo(
    () => (message.evidence ? [] : traceAuthorityOverlaps(message.trace ?? [])),
    [message.evidence, message.trace],
  );
  // The spec is a deterministic projection of the answer and its validated
  // evidence: the model never authors layout, and a spec that fails either
  // validator falls back to the prose exactly as streamed - except a blocked
  // answer, whose body the fallback withholds below instead of resurrecting.
  const spec = React.useMemo(
    () =>
      agentAnswerSpec({
        text: message.text,
        evidence: message.evidence ?? null,
        links: extractAnswerLinks(message.text),
        conflicts: agentEvidenceConflicts(overlaps),
        streaming,
      }),
    [message.text, message.evidence, overlaps, streaming],
  );
  // A rejected full spec must not hide a warning, an interaction level or a
  // register status: the safety blocks are re-validated on their own.
  const safetySpec = React.useMemo(
    () => agentSafetySpec(message.evidence ?? null),
    [message.evidence],
  );
  // A blocked answer is withheld, not annotated: neither the spec path nor
  // the prose fallback may show its body, and there is nothing to copy.
  const blocked = evidenceHasBlock(message.evidence ?? null);

  return (
    <View className="self-start">
      <View className="min-w-0">
        <AgentTrace
          trace={message.trace ?? []}
          relations={message.evidence?.relations ?? []}
          streaming={streaming}
          t={t}
        />
        {spec ? (
          <JSONUIProvider registry={agentAnswerRegistry}>
            <Renderer spec={spec} registry={agentAnswerRegistry} includeStandard={false} />
          </JSONUIProvider>
        ) : (
          <>
            {safetySpec ? (
              <JSONUIProvider registry={agentAnswerRegistry}>
                <Renderer
                  spec={safetySpec}
                  registry={agentAnswerRegistry}
                  includeStandard={false}
                />
              </JSONUIProvider>
            ) : (
              <AgentGroundingBanner evidence={message.evidence ?? null} t={t} />
            )}
            {blocked ? (
              // The safety spec already carries the withheld placeholder; only
              // a rejected safety spec needs the fallback one. The streamed
              // prose, its extracted sources and the standing note stay hidden.
              safetySpec ? null : (
                <AgentWithheldNotice />
              )
            ) : (
              <>
                {message.text ? <Markdown text={message.text} /> : null}
                {/* The evidence panel already lists its measured overlaps; use the
                    wire overlaps only when a turn has no evidence panel. */}
                {message.evidence ? null : <AgentConflicts overlaps={overlaps} t={t} />}
                <AgentSources
                  documents={message.evidence?.documents ?? []}
                  conflicts={message.evidence?.conflicts ?? []}
                  sources={extractAnswerLinks(message.text)}
                  graphBuildId={message.evidence?.graphBuildId ?? null}
                  thesaurusEdition={message.evidence?.thesaurusEdition ?? null}
                  t={t}
                />
                <Text className="mt-4 text-xs leading-5 text-muted-foreground">
                  {t("patientContextNote")}
                </Text>
              </>
            )}
          </>
        )}
        <AgentAnswerControls
          copied={copied}
          copyFailed={copyFailed}
          canCopy={message.text.trim().length > 0 && !blocked}
          canRetry={isLast && !busy}
          onCopy={() => void onCopy(message)}
          onRetry={onRetry}
          t={t}
        />
        {isLast && !busy ? <AgentFollowUps onAsk={onAsk} disabled={busy} t={t} /> : null}
      </View>
    </View>
  );
});
