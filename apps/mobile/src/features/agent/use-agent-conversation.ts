import { useCallback, useEffect, useReducer, useRef } from "react";
import { useAuthOwnedMutation } from "@/hooks/use-auth-owned-mutation";
import { invokeAgent, type EveSessionCursor } from "./mutations";
import { evidenceFromTrace, type AgentEvidence } from "./evidence";
import {
  agentConversationSnapshot,
  hydrateAgentConversation,
  saveAgentConversation,
  type RestoredAgentConversation,
} from "./conversation-store";
import {
  agentDisplayText,
  agentTrace,
  conversationReducer,
  type ChatMessage,
  type ConversationEvent,
  type AgentTraceStep,
} from "./model";

/** A turn that settled, either because Eve finished it or because the person stopped it. */
export interface AgentSendOutcome {
  readonly stopped: boolean;
}

interface QueuedAssistantUpdate {
  readonly id: number;
  readonly text: string;
  readonly trace: readonly AgentTraceStep[];
  readonly evidence: AgentEvidence | null;
}

interface ConversationState {
  readonly scope: string;
  readonly messages: readonly ChatMessage[];
  readonly session: EveSessionCursor | null;
}

type ConversationAction =
  | ConversationEvent
  | { kind: "restore"; restored: RestoredAgentConversation }
  | { kind: "session"; session: EveSessionCursor | null };

function conversationStateReducer(
  state: ConversationState,
  action: ConversationAction,
): ConversationState {
  if (action.kind === "restore") {
    return action.restored.scope === state.scope
      ? { scope: state.scope, ...action.restored.snapshot }
      : state;
  }
  if (action.kind === "session") return { ...state, session: action.session };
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
 */
export function useAgentConversation(scope: string, waitingMessage: string, errorMessage: string) {
  const [state, dispatch] = useReducer(
    conversationStateReducer,
    scope,
    (initialScope): ConversationState => ({
      scope: initialScope,
      ...agentConversationSnapshot(initialScope),
    }),
  );
  const sequence = useRef(highestMessageId(state.messages));
  const session = useRef<EveSessionCursor | null>(state.session);
  const controller = useRef<AbortController | null>(null);
  // A turn that starts before the stored window finishes loading must win over
  // that slower read.
  const touched = useRef(false);
  // Stream snapshots arrive faster than React can paint; keep only the newest
  // one and publish it once per animation frame.
  const queued = useRef<QueuedAssistantUpdate | null>(null);
  const frame = useRef<number | null>(null);
  const cancelQueued = useCallback(() => {
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current);
      frame.current = null;
    }
    queued.current = null;
  }, []);
  useEffect(
    () => () => {
      cancelQueued();
      controller.current?.abort();
    },
    [cancelQueued],
  );
  useEffect(() => {
    let active = true;
    void hydrateAgentConversation(scope).then((restored) => {
      if (!active || touched.current) return;
      sequence.current = Math.max(sequence.current, highestMessageId(restored.snapshot.messages));
      session.current = restored.snapshot.session;
      dispatch({ kind: "restore", restored });
    });
    return () => {
      active = false;
    };
  }, [scope]);
  useEffect(() => {
    if (state.scope !== scope) return;
    saveAgentConversation(scope, { session: state.session, messages: state.messages });
  }, [scope, state]);
  const request = useAuthOwnedMutation(
    async (message: string, isCurrent): Promise<AgentSendOutcome> => {
      touched.current = true;
      const userId = ++sequence.current;
      const assistantId = ++sequence.current;
      dispatch({ kind: "user", id: userId, text: message });
      const active = new AbortController();
      controller.current = active;
      const publish = (): void => {
        frame.current = null;
        const update = queued.current;
        queued.current = null;
        if (!update || !isCurrent() || active.signal.aborted) return;
        dispatch({
          kind: "assistant",
          id: update.id,
          text: update.text,
          trace: update.trace,
          evidence: update.evidence,
        });
      };
      try {
        const result = await invokeAgent(message, session.current, {
          signal: active.signal,
          onUpdate: (snapshot) => {
            if (!isCurrent() || active.signal.aborted) return;
            const text = agentDisplayText(snapshot.trace, snapshot.message);
            queued.current = {
              id: assistantId,
              text,
              trace: agentTrace(snapshot.trace),
              evidence: evidenceFromTrace(snapshot.trace, text, message),
            };
            if (frame.current === null) frame.current = requestAnimationFrame(publish);
          },
        });
        cancelQueued();
        if (!isCurrent() || active.signal.aborted) return { stopped: active.signal.aborted };
        session.current = result.session;
        dispatch({ kind: "session", session: result.session });
        // The final snapshot settles every step, even when the transport
        // delivered the turn in one batch and no update was published.
        const text = agentDisplayText(result.trace, result.message || waitingMessage);
        dispatch({
          kind: "assistant",
          id: assistantId,
          text,
          trace: agentTrace(result.trace),
          evidence: evidenceFromTrace(result.trace, text, message),
        });
        return { stopped: false };
      } catch (error) {
        // Stopping aborts the transport. That is a settled turn, not a failure,
        // so the screen keeps the partial answer instead of showing an error.
        if (active.signal.aborted) return { stopped: true };
        throw error;
      } finally {
        cancelQueued();
        if (controller.current === active) controller.current = null;
      }
    },
  );
  return {
    messages: state.messages,
    sessionId: state.session?.sessionId ?? null,
    send: request.run,
    stop: () => {
      controller.current?.abort();
    },
    pending: request.isPending,
    error: request.error ? errorMessage : null,
  };
}
export type AgentSend = ReturnType<typeof useAgentConversation>["send"];
