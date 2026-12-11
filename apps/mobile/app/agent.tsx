import { KeyboardAvoidingView, Platform } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AgentScreen } from "@/features/agent/screen";

/**
 * The assistant route outside the tab shell.
 *
 * The stack header owns the top inset, so this route only guards the bottom
 * edge and lifts the composer above the keyboard.
 */
export default function AgentRoute() {
  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <AgentScreen />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
