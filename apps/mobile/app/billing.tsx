import { KeyboardAvoidingView, Platform } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { BillingScreen } from "@/features/billing/screen";

/**
 * The billing route outside the tab shell.
 *
 * The stack header owns the top inset, so this route only guards the bottom
 * edge and lifts the payment fields above the keyboard.
 */
export default function BillingRoute() {
  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <BillingScreen />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
