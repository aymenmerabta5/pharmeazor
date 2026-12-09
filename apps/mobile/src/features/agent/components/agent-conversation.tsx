import * as React from "react";
import { ActivityIndicator, FlatList, View, type ListRenderItemInfo } from "react-native";
import { LeafGlyph } from "@/components/brand-mark";
import { Text } from "@/components/ui/text";
import { traceAuthorityOverlaps, type ChatMessage } from "../model";
import type { NamespaceTranslate } from "@/lib/i18n";
import { AgentConflicts } from "./agent-conflicts";
import { AgentGroundingBanner } from "./agent-grounding-banner";
import { AgentSources } from "./agent-sources";
import { AgentTrace } from "./agent-trace";

/**
 * The running conversation.
 *
 * User turns are solid olive pills aligned to the end; assistant turns keep the
 * leaf beside a bordered card so the reader can tell who is speaking without
 * reading the text first. The trace sits inside that card, so the reasoning and
 * the answer read as one reply. The list is virtualized and every row is
 * memoized, so a streaming batch only repaints the bubble it changed.
 */
export function AgentConversation({
  messages,
  pending,
  error,
  scrollRef,
  t,
}: {
  messages: readonly ChatMessage[];
  pending: boolean;
  error: string | null;
  scrollRef: React.RefObject<FlatList<ChatMessage> | null>;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element {
  const lastIndex = messages.length - 1;
  const lastMessage = messages[lastIndex];
  // A live trace already shows the turn working; a second marker would only
  // repeat it.
  const liveTrace = lastMessage?.role === "assistant" && (lastMessage.trace?.length ?? 0) > 0;
  const renderMessage = React.useCallback(
    ({ item, index }: ListRenderItemInfo<ChatMessage>) =>
      item.role === "user" ? (
        <UserBubble message={item} />
      ) : (
        <AssistantBubble message={item} streaming={pending && index === lastIndex} t={t} />
      ),
    [lastIndex, pending, t],
  );

  return (
    <FlatList
      ref={scrollRef}
      accessibilityLabel={t("conversationLabel")}
      accessibilityLiveRegion="polite"
      className="flex-1"
      contentContainerClassName="gap-3 px-4 py-4"
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      data={messages}
      keyExtractor={messageKey}
      renderItem={renderMessage}
      ListFooterComponent={
        <>
          {pending && !liveTrace ? <TypingBubble label={t("working")} /> : null}
          {error ? (
            <Text accessibilityRole="alert" className="text-sm text-destructive">
              {error}
            </Text>
          ) : null}
        </>
      }
    />
  );
}

function messageKey(message: ChatMessage): string {
  return String(message.id);
}

const UserBubble = React.memo(function UserBubble({
  message,
}: {
  message: ChatMessage;
}): React.JSX.Element {
  return (
    <View className="max-w-[85%] self-end rounded-3xl bg-primary px-4 py-3">
      <Text className="text-[15px] leading-6 text-primary-foreground">{message.text}</Text>
    </View>
  );
});

const AssistantBubble = React.memo(function AssistantBubble({
  message,
  streaming,
  t,
}: {
  message: ChatMessage;
  streaming: boolean;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element {
  return (
    <View className="max-w-[92%] flex-row items-start gap-2 self-start">
      <View className="mt-0.5 size-7 items-center justify-center rounded-full bg-secondary">
        <LeafGlyph size={13} toneClassName="bg-primary" />
      </View>
      <View className="flex-1 rounded-3xl border border-border bg-card px-4 py-3">
        <AgentTrace trace={message.trace ?? []} streaming={streaming} t={t} />
        <AgentGroundingBanner evidence={message.evidence ?? null} t={t} />
        {message.text ? (
          <Text className="text-[15px] leading-6 text-foreground">{message.text}</Text>
        ) : null}
        {/* The evidence panel already lists its measured overlaps; use the wire
            overlaps only when a turn has no evidence panel. */}
        {message.evidence ? null : (
          <AgentConflicts overlaps={traceAuthorityOverlaps(message.trace ?? [])} t={t} />
        )}
        <AgentSources evidence={message.evidence ?? null} t={t} />
      </View>
    </View>
  );
});

function TypingBubble({ label }: { label: string }): React.JSX.Element {
  return (
    <View className="max-w-[92%] flex-row items-start gap-2 self-start">
      <View className="mt-0.5 size-7 items-center justify-center rounded-full bg-secondary">
        <LeafGlyph size={13} toneClassName="bg-primary" />
      </View>
      <View className="flex-row items-center gap-2 rounded-3xl border border-border bg-card px-4 py-3">
        <ActivityIndicator size="small" />
        <Text className="text-sm text-muted-foreground">{label}</Text>
      </View>
    </View>
  );
}
