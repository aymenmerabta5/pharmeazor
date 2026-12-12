import type * as React from "react";
import { FlatList, View } from "react-native";
import { Link } from "expo-router";
import { Text } from "@/components/ui/text";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { AgentSuggestion, ChatMessage } from "../model";
import { SourceDocumentProvider } from "../source-document-provider";
import { AgentAccountBar } from "./agent-account-bar";
import { AgentConversation } from "./agent-conversation";
import { AgentEmpty } from "./agent-empty";
import { AgentPlanError } from "./agent-plan-error";
import { AgentShareBar } from "./agent-share-bar";
import { AgentShareDialog } from "./agent-share-dialog";
import { AgentSkeleton } from "./agent-skeleton";
import { AgentUpgrade } from "./agent-upgrade";
import type { AgentShare } from "../use-agent-share";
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
  t,
}: AgentViewProps): React.JSX.Element {
  if (isPending || (isAuthenticated && planPending)) return <AgentSkeleton />;
  if (!isAuthenticated) {
    return (
      <View className="flex-1 justify-center bg-background p-6">
        <Card>
          <CardHeader>
            <CardTitle>{t("signInTitle")}</CardTitle>
            <CardDescription>{t("signInDescription")}</CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/auth/sign-in" asChild>
              <Button>
                <Text>{t("signIn")}</Text>
              </Button>
            </Link>
          </CardContent>
        </Card>
      </View>
    );
  }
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
      <AgentShareDialog share={share} t={t} />
    </View>
  );
}
