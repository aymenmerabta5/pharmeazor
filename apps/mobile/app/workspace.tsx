import { KeyboardAvoidingView, Platform } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { WorkspaceScreen } from "@/features/identity-workspace/screen";

/**
 * The workspace route outside the tab shell.
 *
 * The stack header owns the top inset, so this route only guards the bottom
 * edge and lifts the card inputs above the keyboard.
 */
export default function WorkspaceRoute() {
  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <WorkspaceScreen />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
