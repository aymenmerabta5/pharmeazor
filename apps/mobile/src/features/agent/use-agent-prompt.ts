import { useRef } from "react";
import { useForm } from "@tanstack/react-form";
import type { AgentSend } from "./use-agent-conversation";

/**
 * The composer form.
 *
 * A prompt may be text, staged attachments, or both: an attachment-only
 * message is submittable while a ready file is staged, mirroring the web
 * composer's `canSend`. The ready check is read through a ref so the
 * validator always sees the latest staging state.
 */
export function useAgentPrompt(
  send: AgentSend,
  invalidMessage: string,
  hasReadyAttachment: () => boolean = () => false,
) {
  const readyRef = useRef(hasReadyAttachment);
  readyRef.current = hasReadyAttachment;
  const form = useForm({
    defaultValues: { message: "" },
    validators: {
      onSubmit: ({ value }) =>
        (value.message.trim() || readyRef.current()) && value.message.length <= 65536
          ? undefined
          : invalidMessage,
    },
    onSubmit: async ({ value }) => {
      const result = await send(value.message.trim());
      if (result.status === "success" && result.isCurrent()) form.reset();
    },
  });
  return form;
}
export type AgentPromptForm = ReturnType<typeof useAgentPrompt>;
