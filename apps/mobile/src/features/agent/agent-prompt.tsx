import type * as React from "react";
import { useTranslations } from "@/lib/i18n";
import { useAgentPrompt } from "./use-agent-prompt";
import { AgentPromptView } from "./components/agent-prompt";
import type { AgentAttachments } from "./use-agent-attachments";
import type { AgentSend } from "./use-agent-conversation";

export function AgentPrompt({
  send,
  pending,
  onStop,
  attachments,
}: {
  send: AgentSend;
  pending: boolean;
  onStop: () => void;
  attachments: AgentAttachments;
}): React.JSX.Element {
  const t = useTranslations("agent");
  const form = useAgentPrompt(send, t("requestError"), () => attachments.readyCount > 0);
  return (
    <AgentPromptView
      form={form}
      pending={pending}
      label={t("messageLabel")}
      placeholder={t("messagePlaceholder")}
      working={t("working")}
      submitLabel={t("send")}
      stopLabel={t("stop")}
      onStop={onStop}
      files={attachments.attachments}
      readyCount={attachments.readyCount}
      attachLabel={t("attachFiles")}
      attachHint={t("attachHint")}
      onAttach={() => void attachments.pickFiles()}
      onRemoveFile={attachments.remove}
      t={t}
    />
  );
}
