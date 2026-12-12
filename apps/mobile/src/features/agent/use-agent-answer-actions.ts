import { useCallback, useRef, useState } from "react";
import { useCopy } from "@/hooks/use-copy";
import { useTranslations } from "@/lib/i18n";
import { evidenceHasBlock } from "./evidence";
import { lastUserText, type ChatMessage } from "./model";
import type { AgentSend } from "./use-agent-conversation";

/**
 * The actions a settled answer offers: copy its text, or ask the last prompt
 * again.
 *
 * The clipboard outcome lives here so a view only renders what actually
 * happened: a success label after a successful copy, a failure after a failed
 * one, and nothing for the silent actions.
 */
export function useAgentAnswerActions(input: {
  readonly messages: readonly ChatMessage[];
  readonly pending: boolean;
  readonly send: AgentSend;
}) {
  const t = useTranslations("agent");
  const { copy, copied, error } = useCopy({
    successMessage: t("answerCopied"),
    errorMessage: t("copyFailed"),
  });
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [failedId, setFailedId] = useState<number | null>(null);
  // Retry is passed down to memoized bubbles; reading the latest turn through a
  // ref keeps its identity stable while the answer streams.
  const latest = useRef(input);
  latest.current = input;

  const copyAnswer = useCallback(
    async (message: ChatMessage): Promise<void> => {
      const text = message.text.trim();
      // A blocked answer is withheld: its hidden text must never reach the
      // clipboard through a stale control or a future caller.
      if (!text || evidenceHasBlock(message.evidence ?? null)) return;
      const done = await copy(text);
      setCopiedId(done ? message.id : null);
      setFailedId(done ? null : message.id);
    },
    [copy],
  );

  const retry = useCallback((): void => {
    const { messages, pending, send } = latest.current;
    if (pending) return;
    const question = lastUserText(messages);
    if (question) void send(question);
  }, []);

  return {
    copyAnswer,
    retry,
    // useCopy resets `copied` after a moment; the id alone would stay stale.
    copiedId: copied ? copiedId : null,
    copyFailedId: error ? failedId : null,
  };
}

export type AgentAnswerActions = ReturnType<typeof useAgentAnswerActions>;
