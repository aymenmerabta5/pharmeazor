"use client";
import { useMemo, useState } from "react";
import type * as React from "react";
import {
  Marker,
  MarkerContent,
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/chat";
import { isPinnedToBottom } from "@/components/ui/chat/scroller-model";
import { useSurfaceTranslations } from "@/lib/translations";
import type { useAgentConversation } from "../use-agent-conversation";
import { messageEvidence } from "../evidence";
import {
  conversationDisplayText,
  messageAuthorityOverlaps,
  messageText,
  messageTrace,
} from "../model";
import { AgentChatHeader } from "./agent-chat-header";
import { AgentComposer } from "./agent-composer";
import { AgentDropZone } from "./agent-drop-zone";
import { AgentErrorAlert } from "./agent-error-alert";
import { AgentShareDialog } from "./agent-share-dialog";
import { AgentTurn } from "./agent-turn";
import { AgentUserMessage } from "./agent-user-message";

export function AgentChat({
  conversation,
}: {
  conversation: ReturnType<typeof useAgentConversation>;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  // Only the viewport scroll position decides whether "jump to latest" is
  // offered: a reader who scrolled up is reading history, not following the
  // stream.
  const [pinnedToBottom, setPinnedToBottom] = useState(true);
  const display = conversationDisplayText(conversation.messages);
  const { texts, lastAssistantId, streamingTrace, reasoningTurnIds } = display;
  // One pass over the transcript per render: a finished answer's evidence is
  // the same for every message that precedes it, so computing it inside the
  // map would rescan the whole conversation once per row.
  const evidenceByMessage = useMemo(() => {
    const evidence = new Map<string, ReturnType<typeof messageEvidence>>();
    for (const message of conversation.messages) {
      if (message.role !== "assistant") continue;
      const answer = texts.get(message.id) ?? messageText(message);
      if (!answer) continue;
      evidence.set(message.id, messageEvidence(conversation.messages, message.id, answer));
    }
    return evidence;
  }, [conversation.messages, texts]);
  return (
    <section className="flex min-h-0 flex-1 flex-col px-4 sm:px-6">
      <AgentDropZone
        onFiles={conversation.addFiles}
        className="flex min-h-0 w-full flex-1 flex-col"
      >
        <AgentChatHeader
          title={conversation.title}
          share={conversation.share}
          onNewChat={conversation.newChat}
          onOpenShares={conversation.share.openManager}
        />
        <MessageScrollerProvider autoScroll>
          <MessageScroller className="min-h-0 flex-1">
            <MessageScrollerViewport
              className="agent-scrollbar pt-4"
              onScroll={(event) => {
                const viewport = event.currentTarget;
                setPinnedToBottom(
                  isPinnedToBottom({
                    scrollTop: viewport.scrollTop,
                    scrollHeight: viewport.scrollHeight,
                    clientHeight: viewport.clientHeight,
                  }),
                );
              }}
            >
              <MessageScrollerContent
                role="log"
                aria-label={t("conversationLabel")}
                className="gap-10 p-0 pb-8"
              >
                {conversation.messages.map((message) => {
                  const text = texts.get(message.id) ?? messageText(message);
                  if (message.role === "user") {
                    return <AgentUserMessage key={message.id} message={message} />;
                  }
                  const trace = reasoningTurnIds.has(message.metadata?.turnId ?? "")
                    ? messageTrace(message).filter((entry) => entry.type !== "reasoning")
                    : messageTrace(message);
                  if (!text && trace.length === 0) return null;
                  const streaming = message.metadata?.status === "streaming";
                  return (
                    <MessageScrollerItem
                      key={message.id}
                      id={message.id}
                      messageId={message.id}
                      // The polite log holds token updates while the answer is
                      // busy and announces it once when it completes.
                      aria-busy={streaming || undefined}
                    >
                      <AgentTurn
                        text={text}
                        trace={trace}
                        evidence={evidenceByMessage.get(message.id) ?? null}
                        overlaps={messageAuthorityOverlaps(message)}
                        streaming={streaming}
                        isLast={message.id === lastAssistantId}
                        busy={conversation.busy}
                        onAsk={conversation.ask}
                        onRetry={conversation.retry}
                      />
                    </MessageScrollerItem>
                  );
                })}
                {conversation.streaming && !streamingTrace ? (
                  <MessageScrollerItem messageId="streaming" aria-busy>
                    <Marker>
                      <MarkerContent className="ph-shimmer">{t("streaming")}</MarkerContent>
                    </Marker>
                  </MessageScrollerItem>
                ) : null}
              </MessageScrollerContent>
            </MessageScrollerViewport>
            {pinnedToBottom ? null : <MessageScrollerButton />}
          </MessageScroller>
        </MessageScrollerProvider>
        {conversation.error ? (
          <AgentErrorAlert error={conversation.error} className="mt-3" />
        ) : null}
        <div className="shrink-0 pt-3">
          <AgentComposer
            input={conversation.input}
            onInputChange={conversation.setInput}
            onSend={conversation.submit}
            onStop={conversation.stop}
            busy={conversation.busy}
            cancelling={conversation.cancelling}
            canSend={conversation.canSend}
            files={conversation.files}
            onAddFiles={conversation.addFiles}
            onRemoveFile={conversation.removeFile}
          />
        </div>
        <p className="shrink-0 pb-4 pt-2 text-center text-[0.6875rem] leading-4 text-muted-foreground">
          {t("homeDisclaimer")}
        </p>
      </AgentDropZone>
      <AgentShareDialog share={conversation.share} />
    </section>
  );
}
