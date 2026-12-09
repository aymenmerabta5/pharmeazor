import { AgentScreen } from "@/features/agent/screen";
import { consumeInitialPrompt } from "@/features/agent/initial-prompt";
import { usePendingInitialPrompt } from "@/features/agent/use-pending-initial-prompt";

export default function AssistantRoute() {
  const prompt = usePendingInitialPrompt();
  return (
    <AgentScreen
      initialPrompt={prompt ?? undefined}
      onInitialPromptConsumed={consumeInitialPrompt}
    />
  );
}
