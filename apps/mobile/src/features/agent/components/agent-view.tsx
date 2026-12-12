import * as React from "react";
import { FlatList, View } from "react-native";
import type { AgentSuggestion, ChatMessage } from "../model";
import { SourceDocumentProvider } from "../source-document-provider";
import { AgentAccountBar } from "./agent-account-bar";
import { AgentConversation } from "./agent-conversation";
import { AgentConversationToolbar } from "./agent-conversation-toolbar";
import { AgentEmpty } from "./agent-empty";
import { AgentPlanError } from "./agent-plan-error";
import { AgentSignInCard } from "./agent-sign-in-card";
import { AgentShareBar } from "./agent-share-bar";
import { AgentViewDialogs } from "./agent-view-dialogs";
import { AgentSkeleton } from "./agent-skeleton";
import { AgentUpgrade } from "./agent-upgrade";
import type { AgentShare } from "../use-agent-share";
import type { AgentConversationController } from "../use-agent-conversation";
import type { ScrollToEndHandler } from "../use-scroll-to-end";
import type { NamespaceTranslate } from "@/lib/i18n";

export interface AgentAccount {
  initials: string;
  name: string | null;
  email: string | null;
  planName: string | null;
}

export interface AgentViewProps {
  isPending: boolean;
  isAuthenticated: boolean;
  planPending: boolean;
  planError: boolean;
  onRetryPlan(): void;
  subscribed: boolean;
  account: AgentAccount;
  onManagePlan(): void;
  error: string | null;
  messages: readonly ChatMessage[];
  pending: boolean;
  suggestions: readonly AgentSuggestion[];
  composer: React.ReactNode;
  scrollRef: React.RefObject<FlatList<ChatMessage> | null>;
  onScroll: ScrollToEndHandler;
  onAsk: (question: string) => void;
  copiedAnswerId: number | null;
  copyFailedAnswerId: number | null;
  onCopyAnswer(message: ChatMessage): Promise<void>;
  onRetryAnswer(): void;
  share: AgentShare;
  history: AgentConversationController["history"];
  onResumeConversation(id: string): void;
  onNewConversation(): void;
  t: NamespaceTranslate<"agent">;
}

export function AgentView({
  isPending,
  isAuthenticated,
  planPending,
  planError,
  onRetryPlan,
  subscribed,
  account,
  onManagePlan,
  error,
  messages,
  pending,
  suggestions,
  composer,
  scrollRef,
  onScroll,
  onAsk,
  copiedAnswerId,
  copyFailedAnswerId,
  onCopyAnswer,
  onRetryAnswer,
  share,
  history,
  onResumeConversation,
  onNewConversation,
  t,
}: AgentViewProps): React.JSX.Element {
  const [historyOpen, setHistoryOpen] = React.useState(false);
  if (isPending || (isAuthenticated && planPending)) return <AgentSkeleton />;
  if (!isAuthenticated) return <AgentSignInCard t={t} />;
  return (
    <View className="flex-1 bg-background">
      <AgentAccountBar
        initials={account.initials}
        name={account.name}
        email={account.email}
        planName={account.planName}
        onManagePlan={onManagePlan}
        t={t}
      />
      {planError ? (
        <AgentPlanError onRetry={onRetryPlan} t={t} />
      ) : !subscribed ? (
        <AgentUpgrade onManagePlan={onManagePlan} t={t} />
      ) : (
        <>
          <AgentConversationToolbar
            t={t}
            onHistoryPress={() => {
              setHistoryOpen(true);
              void history.refresh();
            }}
            onNewConversation={onNewConversation}
          />
          {/* Link management stays reachable before the first answer; only the
              conversation itself needs the source-document provider. */}
          <AgentShareBar share={share} t={t} />
          {messages.length === 0 ? (
            <AgentEmpty suggestions={suggestions} onSuggestion={onAsk} error={error} t={t} />
          ) : (
            <SourceDocumentProvider>
              <AgentConversation
                messages={messages}
                pending={pending}
                error={error}
                scrollRef={scrollRef}
                onScroll={onScroll}
                copiedAnswerId={copiedAnswerId}
                copyFailedAnswerId={copyFailedAnswerId}
                onCopyAnswer={onCopyAnswer}
                onRetryAnswer={onRetryAnswer}
                onAsk={onAsk}
                t={t}
              />
            </SourceDocumentProvider>
          )}
        </>
      )}
      {subscribed ? (
        <View className="border-t border-border bg-background px-4 pb-3 pt-3">{composer}</View>
      ) : null}
      <AgentViewDialogs
        share={share}
        historyOpen={historyOpen}
        onHistoryOpenChange={setHistoryOpen}
        history={history}
        onResumeConversation={onResumeConversation}
        onNewConversation={onNewConversation}
        t={t}
      />
    </View>
  );
}
