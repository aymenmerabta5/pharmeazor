import { useCallback, useEffect, useReducer, useRef } from "react";
import { useAuthOwnedMutation } from "@/hooks/use-auth-owned-mutation";
import { invokeAgent, type EveSessionCursor } from "./mutations";
import { agentDisplayText, agentTrace, conversationReducer, type AgentTraceStep } from "./model";

/** A turn that settled, either because Eve finished it or because the person stopped it. */
export interface AgentSendOutcome {
  readonly stopped: boolean;
}

interface QueuedAssistantUpdate {
  readonly id: number;
  readonly text: string;
  readonly trace: readonly AgentTraceStep[];
}

export function useAgentConversation(waitingMessage: string, errorMessage: string) {
  const [messages, dispatch] = useReducer(conversationReducer, []);
  const sequence = useRef(0);
  const session = useRef<EveSessionCursor | null>(null);
  const controller = useRef<AbortController | null>(null);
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
  const request = useAuthOwnedMutation(
    async (message: string, isCurrent): Promise<AgentSendOutcome> => {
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
        });
      };
      try {
        const result = await invokeAgent(message, session.current, {
          signal: active.signal,
          onUpdate: (snapshot) => {
            if (!isCurrent() || active.signal.aborted) return;
            queued.current = {
              id: assistantId,
              text: agentDisplayText(snapshot.trace, snapshot.message),
              trace: agentTrace(snapshot.trace),
            };
            if (frame.current === null) frame.current = requestAnimationFrame(publish);
          },
        });
        cancelQueued();
        if (!isCurrent() || active.signal.aborted) return { stopped: active.signal.aborted };
        session.current = result.session;
        // The final snapshot settles every step, even when the transport
        // delivered the turn in one batch and no update was published.
        dispatch({
          kind: "assistant",
          id: assistantId,
          text: agentDisplayText(result.trace, result.message || waitingMessage),
          trace: agentTrace(result.trace),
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
    messages,
    sessionId: session.current?.sessionId ?? null,
    send: request.run,
    stop: () => {
      controller.current?.abort();
    },
    pending: request.isPending,
    error: request.error ? errorMessage : null,
  };
}
export type AgentSend = ReturnType<typeof useAgentConversation>["send"];
