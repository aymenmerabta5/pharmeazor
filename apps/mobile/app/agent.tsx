import { KeyboardAvoidingView, Platform } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { AgentScreen } from "@/features/agent/screen";

/**
 * The assistant route outside the tab shell.
 *
 * The stack header owns the top inset, so this route only guards the bottom
 * edge and lifts the composer above the keyboard.
 */
export default function AgentRoute() {
  // A forked share names the owned session it created (`?c=<sessionId>`,
  // like the web agent route and the `(tabs)/assistant` route); the screen
  // resumes it once entitled.
  const params = useLocalSearchParams<{ c?: string }>();
  const conversationId = typeof params.c === "string" && params.c ? params.c : undefined;
  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <AgentScreen initialConversationId={conversationId} />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
