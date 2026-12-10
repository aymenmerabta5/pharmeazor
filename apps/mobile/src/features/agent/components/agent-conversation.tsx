import * as React from "react";
import { ActivityIndicator, FlatList, View, type ListRenderItemInfo } from "react-native";
import { useResolveClassNames } from "uniwind";
import { LeafGlyph } from "@/components/brand-mark";
import { Text } from "@/components/ui/text";
import type { ChatMessage } from "../model";
import type { ScrollToEndHandler } from "../use-scroll-to-end";
import type { NamespaceTranslate } from "@/lib/i18n";
import { AssistantBubble } from "./assistant-bubble";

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
  onScroll,
  copiedAnswerId,
  copyFailedAnswerId,
  onCopyAnswer,
  onRetryAnswer,
  onAsk,
  t,
}: {
  messages: readonly ChatMessage[];
  pending: boolean;
  error: string | null;
  scrollRef: React.RefObject<FlatList<ChatMessage> | null>;
  onScroll: ScrollToEndHandler;
  copiedAnswerId: number | null;
  copyFailedAnswerId: number | null;
  onCopyAnswer(message: ChatMessage): Promise<void>;
  onRetryAnswer(): void;
  onAsk(question: string): void;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element {
  const lastIndex = messages.length - 1;
  const lastMessage = messages[lastIndex];
  let lastAssistantIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === "assistant") {
      lastAssistantIndex = index;
      break;
    }
  }
  // A live trace already shows the turn working; a second marker would only
  // repeat it.
  const liveTrace = lastMessage?.role === "assistant" && (lastMessage.trace?.length ?? 0) > 0;
  const renderMessage = React.useCallback(
    ({ item, index }: ListRenderItemInfo<ChatMessage>) =>
      item.role === "user" ? (
        <UserBubble message={item} />
      ) : (
        <AssistantBubble
          message={item}
          streaming={pending && index === lastIndex}
          isLast={index === lastAssistantIndex}
          busy={pending}
          copied={copiedAnswerId === item.id}
          copyFailed={copyFailedAnswerId === item.id}
          onCopy={onCopyAnswer}
          onRetry={onRetryAnswer}
          onAsk={onAsk}
          t={t}
        />
      ),
    [
      copiedAnswerId,
      copyFailedAnswerId,
      lastAssistantIndex,
      lastIndex,
      onAsk,
      onCopyAnswer,
      onRetryAnswer,
      pending,
      t,
    ],
  );

  return (
    <FlatList
      ref={scrollRef}
      onScroll={onScroll}
      scrollEventThrottle={16}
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

function TypingBubble({ label }: { label: string }): React.JSX.Element {
  const indicatorColor = useResolveClassNames("text-muted-foreground").color;
  return (
    <View className="max-w-[92%] flex-row items-start gap-2 self-start">
      <View className="mt-0.5 size-7 items-center justify-center rounded-full bg-secondary">
        <LeafGlyph size={13} toneClassName="bg-primary" />
      </View>
      <View className="flex-row items-center gap-2 rounded-3xl border border-border bg-card px-4 py-3">
        <ActivityIndicator size="small" color={indicatorColor} />
        <Text className="text-sm text-muted-foreground">{label}</Text>
      </View>
    </View>
  );
}
