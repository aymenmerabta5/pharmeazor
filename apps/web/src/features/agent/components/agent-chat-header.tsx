"use client";
import type * as React from "react";
import { Link2, Plus, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSurfaceTranslations } from "@/lib/translations";
import type { useAgentConversation } from "../use-agent-conversation";
import { AgentBrandMark } from "./agent-brand-mark";

/**
 * The conversation header: title, shared-link manager, share action, and the
 * mobile new-chat action.
 *
 * The manager has its own persistent trigger because a share toast is
 * transient: the links stay revocable after it disappears.
 */
export function AgentChatHeader({
  title,
  share,
  onNewChat,
  onOpenShares,
}: {
  title: string | null;
  share: ReturnType<typeof useAgentConversation>["share"];
  onNewChat(): void;
  onOpenShares(): void;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  return (
    <header className="flex h-16 shrink-0 items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <AgentBrandMark className="size-8 rounded-lg lg:hidden" />
        <h1 className="truncate text-[0.9375rem] font-semibold">
          {title ?? t("conversationTitle")}
        </h1>
      </div>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-9 rounded-lg"
          aria-label={t("manageLinks")}
          onClick={onOpenShares}
        >
          <Link2 className="size-4" aria-hidden />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 gap-2 rounded-lg"
          disabled={!share.canShare}
          aria-busy={share.sharing}
          aria-label={share.sharing ? t("sharing") : t("share")}
          onClick={() => void share.share()}
        >
          <Share2 className="size-4" aria-hidden />
          <span className="hidden sm:inline">{share.sharing ? t("sharing") : t("share")}</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-9 rounded-lg lg:hidden"
          aria-label={t("newQuestion")}
          onClick={onNewChat}
        >
          <Plus className="size-4" aria-hidden />
        </Button>
      </div>
    </header>
  );
}
