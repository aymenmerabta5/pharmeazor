import * as React from "react";
import { useCallback } from "react";
import { useAgentAnswerActions } from "./use-agent-answer-actions";
import { useAgentConversation } from "./use-agent-conversation";
import { useAgentShare } from "./use-agent-share";
import { useDeepLinkConversation } from "./use-deep-link-conversation";
import { useInitialAgentPrompt } from "./use-initial-agent-prompt";
import { useScrollToEnd } from "./use-scroll-to-end";
import { AgentView } from "./components/agent-view";
import { AgentPrompt } from "./agent-prompt";
import type { AgentSuggestion } from "./model";
import { useTranslations } from "@/lib/i18n";

const SUGGESTION_KEYS = ["interactions", "equivalents", "dosage", "safety"] as const;

/**
 * One owner's agent session, composed after the scope resolves.
 *
 * `AgentScreen` keys this by scope owner, so a sign-in or plan change remounts
 * it with fresh conversation state instead of leaking one account's session
 * into the next. The workflow hooks own the state; this container only wires
 * them into `AgentView`.
 */
export function AgentSession({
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
  initialConversationId,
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
  /** Session named by a deep link (share fork `?c=`), resumed once entitled. */
  initialConversationId?: string;
}): React.JSX.Element {
  const t = useTranslations("agent");
  const welcomeT = useTranslations("welcome");
  const conversation = useAgentConversation(
    ownerId ?? "anonymous",
    t("waiting"),
    t("requestError"),
    phase === "authenticated" && subscribed,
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
  useDeepLinkConversation({
    conversationId: initialConversationId,
    phase,
    subscribed,
    resumeConversation: conversation.resumeConversation,
  });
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
      history={conversation.history}
      onResumeConversation={(id) => void conversation.resumeConversation(id)}
      onNewConversation={conversation.newChat}
      composer={
        <AgentPrompt
          send={conversation.send}
          pending={conversation.pending}
          onStop={conversation.stop}
          attachments={conversation.attachments}
        />
      }
      t={t}
    />
  );
}
