"use client";
import * as React from "react";
import { ArrowUp, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useSurfaceTranslations } from "@/lib/translations";
import type { useShareConversation } from "../use-share-conversation";

/** The visitor's first private message, which starts the fork. */
export function ShareComposer({
  conversation,
}: {
  conversation: ReturnType<typeof useShareConversation>;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  const canSend = conversation.input.trim().length > 0 && !conversation.pending;
  return (
    <form
      className="flex w-full flex-col gap-2 rounded-2xl border border-border/80 bg-card p-2 transition-[border-color,box-shadow] focus-within:border-primary/40 focus-within:ring-2 focus-within:ring-primary/15"
      onSubmit={(event) => {
        event.preventDefault();
        conversation.submit();
      }}
    >
      <label htmlFor="shared-prompt" className="sr-only">
        {t("messageLabel")}
      </label>
      <Textarea
        id="shared-prompt"
        dir="auto"
        value={conversation.input}
        onChange={(event) => conversation.setInput(event.target.value)}
        placeholder={t("sharedConversationAskPlaceholder")}
        autoComplete="off"
        rows={2}
        disabled={conversation.pending}
        className="min-h-[64px] resize-none border-0 bg-transparent text-[0.9375rem] leading-6 shadow-none focus-visible:border-0 focus-visible:ring-0 focus-visible:ring-offset-0"
      />
      <div className="flex items-center justify-between gap-2 px-1 pb-1">
        <p className="text-[0.6875rem] leading-4 text-muted-foreground">
          {t("sharedConversationDisclaimer")}
        </p>
        <Button
          type="submit"
          size="icon"
          disabled={!canSend}
          aria-busy={conversation.pending}
          aria-label={conversation.pending ? t("forking") : t("send")}
          className="size-11 shrink-0 rounded-xl border-0 bg-primary text-primary-foreground shadow-none hover:bg-primary/90"
        >
          {conversation.pending ? (
            <Loader2 className="size-5 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <ArrowUp className="size-5" strokeWidth={2.2} aria-hidden />
          )}
        </Button>
      </div>
    </form>
  );
}
