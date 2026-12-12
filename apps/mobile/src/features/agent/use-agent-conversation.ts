import { useCallback, useEffect, useReducer, useRef } from "react";
import {
  agentConversationSnapshot,
  clearAgentConversationFor,
  hydrateAgentConversation,
  hydrateAgentConversationFor,
  saveAgentConversationFor,
  type AgentConversationSnapshot,
} from "./conversation-store";
import type { EveSessionCursor } from "./mutations";
import { conversationReducer, type ChatMessage, type ConversationEvent } from "./model";
import { useAgentAttachments } from "./use-agent-attachments";
import { useAgentHistory } from "./use-agent-history";
import { useAgentTurn, type AgentSendOutcome } from "./use-agent-turn";

export type { AgentSendOutcome };

interface ConversationState {
  readonly scope: string;
  readonly messages: readonly ChatMessage[];
  readonly session: EveSessionCursor | null;
  readonly activeId: string | null;
}

type ConversationAction =
  | ConversationEvent
  | { kind: "restore"; scope: string; snapshot: AgentConversationSnapshot }
  | { kind: "switch"; scope: string; snapshot: AgentConversationSnapshot; activeId: string }
  | { kind: "newChat"; scope: string }
  | { kind: "session"; session: EveSessionCursor | null };

function conversationStateReducer(
  state: ConversationState,
  action: ConversationAction,
): ConversationState {
  if (action.kind === "restore") {
    return action.scope === state.scope
      ? {
          scope: state.scope,
          ...action.snapshot,
          activeId: action.snapshot.session?.sessionId ?? null,
        }
      : state;
  }
  if (action.kind === "switch") {
    return action.scope === state.scope
      ? { scope: state.scope, ...action.snapshot, activeId: action.activeId }
      : state;
  }
  if (action.kind === "newChat") {
    return action.scope === state.scope
      ? { scope: state.scope, messages: [], session: null, activeId: null }
      : state;
  }
  if (action.kind === "session") {
    return {
      ...state,
      session: action.session,
      activeId: action.session?.sessionId ?? state.activeId,
    };
  }
  return { ...state, messages: conversationReducer(state.messages, action) };
}

function highestMessageId(messages: readonly ChatMessage[]): number {
  let highest = 0;
  for (const message of messages) highest = Math.max(highest, message.id);
  return highest;
}

/**
 * The running conversation, kept per auth scope.
 *
 * The assistant tab unmounts on every tab switch, so the transcript and the Eve
 * cursor live in `conversation-store` instead of only in this reducer: memory
 * covers the tab switch, AsyncStorage covers a relaunch. The route is keyed by
 * auth scope, so a different account starts from its own stored window.
 *
 * Each conversation keeps its own stored window on top of the legacy
 * last-active one: resuming from history swaps in that conversation's
 * snapshot and Eve cursor, and a new question clears the current window and
 * starts the next turn in a fresh Eve session. Staged attachments belong to
 * the composer, so they clear on either switch. Running a turn itself —
 * streaming, publishing and settling — belongs to `use-agent-turn`.
 *
 * Persistence happens at the action sites, not in a state-syncing effect:
 * every dispatch goes through `dispatchConversation`, which applies the
 * reducer to the mirrored state, dispatches, and records the resulting
 * snapshot in the store (mirroring `applyItems` in `use-document-annotations`).
 * The store's identity check makes a save that changes nothing — a restore
 * of the window already held — a no-op, and its dirty flag keeps a save made
 * before hydration finished from being rolled back by the slower read.
 */
export function useAgentConversation(
  scope: string,
  waitingMessage: string,
  errorMessage: string,
  historyEnabled = true,
) {
  const [state, dispatch] = useReducer(
    conversationStateReducer,
    scope,
    (initialScope): ConversationState => {
      const snapshot = agentConversationSnapshot(initialScope);
      return { scope: initialScope, ...snapshot, activeId: snapshot.session?.sessionId ?? null };
    },
  );
  const sequence = useRef(highestMessageId(state.messages));
  const session = useRef<EveSessionCursor | null>(state.session);
  // Mirror of the reducer state, kept current by `dispatchConversation` so a
  // dispatch can persist the snapshot it produces without waiting for a render.
  const stateRef = useRef(state);
  const dispatchConversation = useCallback((action: ConversationAction): void => {
    const current = stateRef.current;
    const next = conversationStateReducer(current, action);
    if (next === current) return;
    stateRef.current = next;
    dispatch(action);
    saveAgentConversationFor(next.scope, next.session?.sessionId ?? null, {
      session: next.session,
      messages: next.messages,
    });
  }, []);
  // A turn that starts before the stored window finishes loading must win over
  // that slower read.
  const touched = useRef(false);
  // First prompt of the fresh conversation, used to label its history entry.
  const firstPromptRef = useRef<string | null>(null);
  const attachments = useAgentAttachments();
  const history = useAgentHistory(historyEnabled);
  const turn = useAgentTurn({
    dispatch: dispatchConversation,
    sequence,
    session,
    touched,
    firstPrompt: firstPromptRef,
    takeParts: attachments.takeParts,
    waitingMessage,
    noteFirstPrompt: history.noteFirstPrompt,
  });
  useEffect(() => {
    let active = true;
    void hydrateAgentConversation(scope).then((restored) => {
      if (!active || touched.current) return;
      sequence.current = Math.max(sequence.current, highestMessageId(restored.snapshot.messages));
      session.current = restored.snapshot.session;
      dispatchConversation({
        kind: "restore",
        scope: restored.scope,
        snapshot: restored.snapshot,
      });
    });
    return () => {
      active = false;
    };
  }, [scope, dispatchConversation]);

  const newChat = useCallback((): void => {
    touched.current = true;
    turn.abortTurn();
    attachments.clear();
    firstPromptRef.current = null;
    clearAgentConversationFor(scope, session.current?.sessionId ?? null);
    session.current = null;
    sequence.current = 0;
    dispatchConversation({ kind: "newChat", scope });
  }, [attachments, dispatchConversation, scope, turn.abortTurn]);

  const resumeConversation = useCallback(
    async (conversationId: string): Promise<void> => {
      if (session.current?.sessionId === conversationId) return;
      touched.current = true;
      turn.abortTurn();
      attachments.clear();
      firstPromptRef.current = null;
      const snapshot = await hydrateAgentConversationFor(scope, conversationId);
      const cursor: EveSessionCursor =
        snapshot.session?.sessionId === conversationId
          ? snapshot.session
          : { sessionId: conversationId, nextIndex: 0 };
      sequence.current = Math.max(sequence.current, highestMessageId(snapshot.messages));
      session.current = cursor;
      dispatchConversation({
        kind: "switch",
        scope,
        snapshot: { session: cursor, messages: snapshot.messages },
        activeId: conversationId,
      });
    },
    [attachments, dispatchConversation, scope, turn.abortTurn],
  );

  return {
    messages: state.messages,
    sessionId: state.session?.sessionId ?? null,
    send: turn.send,
    stop: turn.stop,
    pending: turn.pending,
    error: turn.error ? errorMessage : null,
    attachments,
    newChat,
    resumeConversation,
    history: {
      conversations: history.conversations,
      groups: history.groups,
      activeId: state.activeId,
      loading: history.loading,
      error: history.error,
      refresh: history.refresh,
    },
  };
}
export type AgentSend = ReturnType<typeof useAgentConversation>["send"];
export type AgentConversationController = ReturnType<typeof useAgentConversation>;
