import { useEffect, useRef } from "react";

export interface DeepLinkConversationInput {
  /** Session named by a deep link (share fork `?c=`), resumed once entitled. */
  conversationId: string | undefined;
  phase: "pending" | "authenticated" | "anonymous";
  subscribed: boolean;
  resumeConversation(conversationId: string): Promise<void>;
}

/**
 * Resumes a deep-linked conversation exactly once.
 *
 * A share fork lands on the assistant with `?c=` naming the owned session it
 * created; that session is resumed as soon as the account may use the
 * assistant, and the ref guard keeps re-renders (or a changed
 * `resumeConversation` identity within the same handoff) from resuming it
 * twice. Nothing resumes until the authenticated scope is entitled, because
 * an anonymous or unsubscribed run would drop the fork.
 */
export function useDeepLinkConversation({
  conversationId,
  phase,
  subscribed,
  resumeConversation,
}: DeepLinkConversationInput): void {
  const resumedConversationRef = useRef<string | null>(null);

  useEffect(() => {
    if (!conversationId) return;
    if (phase !== "authenticated" || !subscribed) return;
    if (resumedConversationRef.current === conversationId) return;
    resumedConversationRef.current = conversationId;
    void resumeConversation(conversationId);
  }, [conversationId, phase, subscribed, resumeConversation]);
}
