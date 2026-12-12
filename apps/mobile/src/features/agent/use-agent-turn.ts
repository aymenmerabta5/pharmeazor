import { useCallback, useEffect, useRef, type Dispatch, type RefObject } from "react";
import { useAuthOwnedMutation } from "@/hooks/use-auth-owned-mutation";
import { invokeAgent, type EveSessionCursor } from "./mutations";
import { evidenceFromTrace, type AgentEvidence } from "./evidence";
import {
  agentDisplayText,
  agentTrace,
  type AgentAttachmentPart,
  type AgentTraceStep,
  type ConversationEvent,
} from "./model";
import type { EveMessageContent } from "@/lib/eve-client";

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

/** The actions a turn may dispatch into the conversation state. */
type TurnAction = ConversationEvent | { kind: "session"; session: EveSessionCursor | null };

export interface AgentTurnInput {
  readonly dispatch: Dispatch<TurnAction>;
  readonly sequence: RefObject<number>;
  readonly session: RefObject<EveSessionCursor | null>;
  readonly touched: RefObject<boolean>;
  readonly firstPrompt: RefObject<string | null>;
  readonly takeParts: () => Promise<AgentAttachmentPart[]>;
  readonly waitingMessage: string;
  readonly noteFirstPrompt: (sessionId: string, prompt: string) => void;
}

/**
 * One assistant turn: staging the prompt, streaming its snapshots into the
 * transcript and settling the Eve cursor.
 *
 * The conversation hook owns the transcript state, its persistence and the
 * history switches; this hook owns the turn itself. Stream snapshots arrive
 * faster than React can paint, so only the newest one is kept and published
 * once per animation frame. Stopping aborts the transport but keeps the
 * partial answer: a settled turn, not a failure.
 */
export function useAgentTurn(input: AgentTurnInput) {
  const { dispatch, sequence, session, touched, firstPrompt, takeParts, waitingMessage } = input;
  const controller = useRef<AbortController | null>(null);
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
      touched.current = true;
      // Staged bytes travel inline with the prompt, like the web composer:
      // the text part first when there is text, then the file parts.
      const files = await takeParts();
      const text = message.trim();
      if (!text && files.length === 0) return { stopped: false };
      // The first prompt labels the conversation, so an attachment-only
      // message borrows its file names.
      const prompt =
        text ||
        files
          .map((file) => file.filename ?? "")
          .filter(Boolean)
          .join(", ");
      firstPrompt.current ??= prompt;
      const content: EveMessageContent = files.length
        ? text
          ? [{ type: "text", text }, ...files]
          : files
        : text;
      const userId = ++sequence.current;
      const assistantId = ++sequence.current;
      dispatch({
        kind: "user",
        id: userId,
        text,
        ...(files.length > 0
          ? {
              attachments: files.map((file) => ({
                name: file.filename ?? "",
                mediaType: file.mediaType,
              })),
            }
          : {}),
      });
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
        const result = await invokeAgent(content, session.current, {
          signal: active.signal,
          onUpdate: (snapshot) => {
            if (!isCurrent() || active.signal.aborted) return;
            const display = agentDisplayText(snapshot.trace, snapshot.message);
            queued.current = {
              id: assistantId,
              text: display,
              trace: agentTrace(snapshot.trace),
              evidence: evidenceFromTrace(snapshot.trace, display, prompt),
            };
            if (frame.current === null) frame.current = requestAnimationFrame(publish);
          },
        });
        cancelQueued();
        if (!isCurrent() || active.signal.aborted) return { stopped: active.signal.aborted };
        session.current = result.session;
        dispatch({ kind: "session", session: result.session });
        input.noteFirstPrompt(result.session.sessionId, firstPrompt.current ?? prompt);
        // The final snapshot settles every step, even when the transport
        // delivered the turn in one batch and no update was published.
        const display = agentDisplayText(result.trace, result.message || waitingMessage);
        dispatch({
          kind: "assistant",
          id: assistantId,
          text: display,
          trace: agentTrace(result.trace),
          evidence: evidenceFromTrace(result.trace, display, prompt),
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

  const stop = useCallback(() => {
    controller.current?.abort();
  }, []);

  /** Abort the active turn and drop its unpublished stream snapshot. */
  const abortTurn = useCallback(() => {
    controller.current?.abort();
    cancelQueued();
  }, [cancelQueued]);

  return {
    send: request.run,
    pending: request.isPending,
    error: request.error,
    stop,
    abortTurn,
  };
}

export type AgentTurn = ReturnType<typeof useAgentTurn>;
