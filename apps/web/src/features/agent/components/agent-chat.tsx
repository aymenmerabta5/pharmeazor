"use client";
import type * as React from "react";
import { Plus, Share2 } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Marker,
  MarkerContent,
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/chat";
import { useSurfaceTranslations } from "@/lib/translations";
import type { useAgentConversation } from "../use-agent-conversation";
import {
  conversationDisplayText,
  messageAuthorityOverlaps,
  messageText,
  messageTrace,
} from "../model";
import { AgentBrandMark } from "./agent-brand-mark";
import { AgentComposer } from "./agent-composer";
import { AgentDropZone } from "./agent-drop-zone";
import { AgentShareDialog } from "./agent-share-dialog";
import { AgentTurn } from "./agent-turn";
import { AgentUserMessage } from "./agent-user-message";

export function AgentChat({
  conversation,
}: {
  conversation: ReturnType<typeof useAgentConversation>;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  const display = conversationDisplayText(conversation.messages);
  const { texts, lastAssistantId, streamingTrace, reasoningTurnIds } = display;
  return (
    <section className="flex min-h-0 flex-1 flex-col px-4 sm:px-6">
      <AgentDropZone
        onFiles={conversation.addFiles}
        className="flex min-h-0 w-full flex-1 flex-col"
      >
        <header className="flex h-16 shrink-0 items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <AgentBrandMark className="size-8 rounded-lg lg:hidden" />
            <h1 className="truncate text-[0.9375rem] font-semibold">
              {conversation.title ?? t("conversationTitle")}
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 gap-2 rounded-lg"
              disabled={!conversation.share.canShare}
              aria-busy={conversation.share.sharing}
              aria-label={conversation.share.sharing ? t("sharing") : t("share")}
              onClick={() => void conversation.share.share()}
            >
              <Share2 className="size-4" aria-hidden />
              <span className="hidden sm:inline">
                {conversation.share.sharing ? t("sharing") : t("share")}
              </span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-9 rounded-lg lg:hidden"
              aria-label={t("newQuestion")}
              onClick={conversation.newChat}
            >
              <Plus className="size-4" aria-hidden />
            </Button>
          </div>
        </header>
        <MessageScrollerProvider autoScroll>
          <MessageScroller className="min-h-0 flex-1">
            <MessageScrollerViewport className="agent-scrollbar pt-4">
              <MessageScrollerContent
                role="log"
                aria-live="polite"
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
                  return (
                    <MessageScrollerItem key={message.id} id={message.id} messageId={message.id}>
                      <AgentTurn
                        text={text}
                        trace={trace}
                        overlaps={messageAuthorityOverlaps(message)}
                        streaming={message.metadata?.status === "streaming"}
                        isLast={message.id === lastAssistantId}
                        busy={conversation.busy}
                        onAsk={conversation.ask}
                        onRetry={conversation.retry}
                      />
                    </MessageScrollerItem>
                  );
                })}
                {conversation.streaming && !streamingTrace ? (
                  <MessageScrollerItem messageId="streaming">
                    <Marker>
                      <MarkerContent className="shimmer">{t("streaming")}</MarkerContent>
                    </Marker>
                  </MessageScrollerItem>
                ) : null}
              </MessageScrollerContent>
            </MessageScrollerViewport>
          </MessageScroller>
        </MessageScrollerProvider>
        {conversation.error ? (
          <Alert variant="destructive" className="mt-3">
            <AlertTitle>{t("requestError")}</AlertTitle>
            <AlertDescription className="break-all text-xs">
              {String(conversation.error)}
            </AlertDescription>
          </Alert>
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
