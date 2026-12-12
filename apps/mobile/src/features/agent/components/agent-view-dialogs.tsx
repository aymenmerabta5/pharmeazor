import * as React from "react";
import type { NamespaceTranslate } from "@/lib/i18n";
import type { AgentShare } from "../use-agent-share";
import type { AgentConversationController } from "../use-agent-conversation";
import { AgentHistoryDialog } from "./agent-history-dialog";
import { AgentShareDialog } from "./agent-share-dialog";

/**
 * The agent view's dialog layer: the shared-link manager and the
 * conversation-history dialog, rendered above the conversation surface.
 * Both are pure views over the share/history workflows the session owns.
 */
export function AgentViewDialogs({
  share,
  historyOpen,
  onHistoryOpenChange,
  history,
  onResumeConversation,
  onNewConversation,
  t,
}: {
  share: AgentShare;
  historyOpen: boolean;
  onHistoryOpenChange(open: boolean): void;
  history: AgentConversationController["history"];
  onResumeConversation(id: string): void;
  onNewConversation(): void;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element {
  return (
    <>
      <AgentShareDialog share={share} t={t} />
      <AgentHistoryDialog
        open={historyOpen}
        onOpenChange={onHistoryOpenChange}
        groups={history.groups}
        conversations={history.conversations}
        activeId={history.activeId}
        loading={history.loading}
        onSelect={(id) => void onResumeConversation(id)}
        onNewChat={onNewConversation}
        t={t}
      />
    </>
  );
}
