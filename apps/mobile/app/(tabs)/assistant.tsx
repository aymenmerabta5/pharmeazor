import { useLocalSearchParams } from "expo-router";
import { AgentScreen } from "@/features/agent/screen";
import { consumeInitialPrompt } from "@/features/agent/initial-prompt";
import { usePendingInitialPrompt } from "@/features/agent/use-pending-initial-prompt";

export default function AssistantRoute() {
  const prompt = usePendingInitialPrompt();
  // A forked share names the owned session it created (`?c=<sessionId>`,
  // like the web agent route); the screen resumes it once entitled.
  const params = useLocalSearchParams<{ c?: string }>();
  const conversationId = typeof params.c === "string" && params.c ? params.c : undefined;
  return (
    <AgentScreen
      initialPrompt={prompt ?? undefined}
      onInitialPromptConsumed={consumeInitialPrompt}
      initialConversationId={conversationId}
    />
  );
}
