import * as React from "react";
import {
  fallbackConversationTitle,
  groupAgentConversations,
  type AgentConversationGroups,
  type AgentConversationSummary,
} from "./model";
import { listAgentConversations, requestAgentConversationTitle } from "./mutations";

/**
 * The signed-in owner's conversation history.
 *
 * The list comes from the same `/api/agent/conversations` route the web
 * surface reads: titled rows only, newest activity first. A fresh session is
 * labelled locally from its first prompt, then the server title replaces the
 * fallback when it lands, exactly like the web conversation hook.
 */
export function useAgentHistory(enabled: boolean) {
  const [conversations, setConversations] = React.useState<AgentConversationSummary[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState(false);
  const controller = React.useRef<AbortController | null>(null);
  // Sessions that already carry a title, so the title request fires once.
  const titledRef = React.useRef<Set<string>>(new Set());
  // Latest list for the first-prompt bookkeeping below.
  const conversationsRef = React.useRef<AgentConversationSummary[]>([]);
  conversationsRef.current = conversations;

  React.useEffect(() => () => controller.current?.abort(), []);

  const refresh = React.useCallback(async (): Promise<void> => {
    controller.current?.abort();
    const active = new AbortController();
    controller.current = active;
    setLoading(true);
    setError(false);
    try {
      const next = await listAgentConversations(active.signal);
      if (active.signal.aborted) return;
      for (const conversation of next) {
        if (conversation.title) titledRef.current.add(conversation.id);
      }
      setConversations([...next]);
    } catch {
      if (!active.signal.aborted) setError(true);
    } finally {
      if (!active.signal.aborted) setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (enabled) void refresh();
  }, [enabled, refresh]);

  const applyTitle = React.useCallback((conversation: AgentConversationSummary | null) => {
    if (!conversation?.title) return;
    titledRef.current.add(conversation.id);
    setConversations((previous) =>
      previous.map((item) =>
        item.id === conversation.id ? { ...item, title: conversation.title } : item,
      ),
    );
  }, []);

  /**
   * Label a session from its first prompt, once. The fallback keeps the
   * history usable before (or without) the generated title.
   */
  const noteFirstPrompt = React.useCallback(
    (sessionId: string, prompt: string): void => {
      if (titledRef.current.has(sessionId)) return;
      titledRef.current.add(sessionId);
      const fallback = fallbackConversationTitle(prompt);
      setConversations((previous) =>
        previous.some((conversation) => conversation.id === sessionId)
          ? previous
          : [
              { id: sessionId, title: fallback || null, updatedAt: new Date().toISOString() },
              ...previous,
            ],
      );
      void requestAgentConversationTitle({ eveSessionId: sessionId, prompt })
        .then(applyTitle)
        .catch(() => undefined);
    },
    [applyTitle],
  );

  const groups = React.useMemo(
    (): AgentConversationGroups => groupAgentConversations(conversations),
    [conversations],
  );

  return {
    conversations,
    groups,
    loading,
    error,
    refresh,
    noteFirstPrompt,
  };
}

export type AgentHistory = ReturnType<typeof useAgentHistory>;
