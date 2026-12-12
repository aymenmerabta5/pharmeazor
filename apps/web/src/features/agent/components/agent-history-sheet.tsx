"use client";
import type * as React from "react";
import { History } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useSurfaceTranslations } from "@/lib/translations";
import type { useAgentConversation } from "../use-agent-conversation";
import { AgentConversationLink } from "./agent-conversation-link";

/** The conversation history panel, grouped into today and earlier. */
export function AgentHistorySheet({
  conversation,
}: {
  conversation: ReturnType<typeof useAgentConversation>;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  const { activeId, conversations, groups } = conversation.history;
  return (
    <Sheet>
      <SheetTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t("conversationHistory")}
            className="mt-2 size-10 rounded-lg text-muted-foreground hover:bg-accent hover:text-primary"
          />
        }
      >
        <History className="size-5" strokeWidth={1.75} aria-hidden />
      </SheetTrigger>
      <SheetContent
        side="start"
        className="agent-shell flex w-[min(340px,calc(100%-24px))] flex-col gap-5 bg-sidebar p-5"
      >
        <SheetHeader>
          <SheetTitle>{t("historyTitle")}</SheetTitle>
          <SheetDescription>{t("historyDescription")}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {conversation.title ? (
            <div className="rounded-xl border border-border/80 bg-card p-4 shadow-control">
              <p className="break-words text-sm font-medium leading-6">{conversation.title}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t("historyItemMeta", { count: conversation.messages.length })}
              </p>
            </div>
          ) : null}
          {conversations.length === 0 ? (
            <div
              className={
                conversation.title
                  ? "mt-4 rounded-xl border border-dashed border-border p-5"
                  : "rounded-xl border border-dashed border-border p-5"
              }
            >
              <p className="text-sm font-medium">{t("historyEmpty")}</p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {t("historyEmptyDescription")}
              </p>
            </div>
          ) : (
            <>
              {groups.today.length > 0 ? (
                <>
                  <p className="mt-5 px-3 text-[0.625rem] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                    {t("today")}
                  </p>
                  <nav aria-label={t("today")} className="mt-2 flex flex-col gap-0.5">
                    {groups.today.map((item) => (
                      <AgentConversationLink
                        key={item.id}
                        conversation={item}
                        selected={item.id === activeId}
                        label={item.title ?? t("conversationTitle")}
                      />
                    ))}
                  </nav>
                </>
              ) : null}
              {groups.earlier.length > 0 ? (
                <>
                  <p className="mt-5 px-3 text-[0.625rem] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                    {t("earlier")}
                  </p>
                  <nav aria-label={t("earlier")} className="mt-2 flex flex-col gap-0.5">
                    {groups.earlier.map((item) => (
                      <AgentConversationLink
                        key={item.id}
                        conversation={item}
                        selected={item.id === activeId}
                        label={item.title ?? t("conversationTitle")}
                      />
                    ))}
                  </nav>
                </>
              ) : null}
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
