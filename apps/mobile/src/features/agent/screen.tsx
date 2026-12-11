import type * as React from "react";
import { useCallback } from "react";
import { useRouter } from "expo-router";
import { useAgentScope } from "./use-agent-scope";
import { useAgentAnswerActions } from "./use-agent-answer-actions";
import { useAgentConversation } from "./use-agent-conversation";
import { useAgentShare } from "./use-agent-share";
import { useInitialAgentPrompt } from "./use-initial-agent-prompt";
import { useScrollToEnd } from "./use-scroll-to-end";
import { AgentView } from "./components/agent-view";
import { AgentPrompt } from "./agent-prompt";
import type { AgentSuggestion } from "./model";
import { useTranslations } from "@/lib/i18n";

const SUGGESTION_KEYS = ["interactions", "equivalents", "dosage", "safety"] as const;

export function AgentScreen({
  initialPrompt,
  onInitialPromptConsumed,
}: {
  initialPrompt?: string;
  onInitialPromptConsumed?: () => void;
}): React.JSX.Element {
  const scope = useAgentScope();
  const router = useRouter();
  return (
    <AgentSession
      key={`${scope.key}:${scope.ownerId ?? "anonymous"}`}
      ownerId={scope.ownerId}
      phase={scope.phase}
      subscribed={scope.subscribed}
      entitlementPending={scope.entitlementPending}
      entitlementError={scope.entitlementError}
      onRetryEntitlement={scope.retryEntitlement}
      account={{
        initials: scope.initials,
        name: scope.name,
        email: scope.email,
        planName: scope.planName,
      }}
      onManagePlan={() => router.push("/billing")}
      initialPrompt={initialPrompt}
      onInitialPromptConsumed={onInitialPromptConsumed}
    />
  );
}

function AgentSession({
  ownerId,
  phase,
  subscribed,
  entitlementPending,
  entitlementError,
  onRetryEntitlement,
  account,
  onManagePlan,
  initialPrompt,
  onInitialPromptConsumed,
}: {
  ownerId: string | null;
  phase: "pending" | "authenticated" | "anonymous";
  subscribed: boolean;
  entitlementPending: boolean;
  entitlementError: boolean;
  onRetryEntitlement(): void;
  account: {
    initials: string;
    name: string | null;
    email: string | null;
    planName: string | null;
  };
  onManagePlan(): void;
  initialPrompt?: string;
  onInitialPromptConsumed?: () => void;
}): React.JSX.Element {
  const t = useTranslations("agent");
  const welcomeT = useTranslations("welcome");
  const conversation = useAgentConversation(
    ownerId ?? "anonymous",
    t("waiting"),
    t("requestError"),
  );
  const answerActions = useAgentAnswerActions({
    messages: conversation.messages,
    pending: conversation.pending,
    send: conversation.send,
  });
  const ask = useCallback(
    (question: string) => {
      void conversation.send(question);
    },
    [conversation.send],
  );
  const share = useAgentShare({
    eveSessionId: conversation.sessionId,
    messages: conversation.messages,
  });
  const { ref: scrollRef, onScroll } = useScrollToEnd(conversation.messages, conversation.pending);
  useInitialAgentPrompt(
    initialPrompt,
    conversation.send,
    conversation.pending,
    phase === "authenticated" && subscribed,
    onInitialPromptConsumed,
  );
  const suggestions: AgentSuggestion[] = SUGGESTION_KEYS.map((key) => ({
    key,
    label: welcomeT(`suggestions.${key}.label`),
    question: welcomeT(`suggestions.${key}.question`),
  }));
  return (
    <AgentView
      messages={conversation.messages}
      error={conversation.error}
      isPending={phase === "pending"}
      isAuthenticated={phase === "authenticated"}
      planPending={entitlementPending}
      planError={entitlementError}
      onRetryPlan={onRetryEntitlement}
      subscribed={subscribed}
      account={account}
      onManagePlan={onManagePlan}
      pending={conversation.pending}
      suggestions={suggestions}
      scrollRef={scrollRef}
      onScroll={onScroll}
      onAsk={ask}
      copiedAnswerId={answerActions.copiedId}
      copyFailedAnswerId={answerActions.copyFailedId}
      onCopyAnswer={answerActions.copyAnswer}
      onRetryAnswer={answerActions.retry}
      share={share}
      composer={
        <AgentPrompt
          send={conversation.send}
          pending={conversation.pending}
          onStop={conversation.stop}
        />
      }
      t={t}
    />
  );
}
