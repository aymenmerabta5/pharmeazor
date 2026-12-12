import { messageEvidence } from "./evidence";
import { messageText, type AgentMessageLike } from "./model";

/**
 * Project every finished assistant answer's evidence once per transcript change.
 *
 * A message's evidence covers the messages before it, so computing it inside the
 * render loop would rescan the whole conversation once per row.
 */
export function buildMessageEvidence(
  messages: readonly AgentMessageLike[],
  texts: ReadonlyMap<string, string>,
): Map<string, ReturnType<typeof messageEvidence>> {
  const evidence = new Map<string, ReturnType<typeof messageEvidence>>();
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    const answer = texts.get(message.id) ?? messageText(message);
    if (!answer) continue;
    evidence.set(message.id, messageEvidence(messages, message.id, answer));
  }
  return evidence;
}
