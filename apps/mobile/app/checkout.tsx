import { KeyboardAvoidingView, Platform } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CheckoutScreen } from "@/features/checkout/screen";

/**
 * The checkout route outside the tab shell.
 *
 * Like billing, the stack header owns the top inset; this route only guards
 * the bottom edge and lifts the content above the keyboard. It stays outside
 * the protected stack so a signed-out visitor sees the screen's sign-in
 * prompt instead of being redirected away.
 */
export default function CheckoutRoute() {
  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <CheckoutScreen />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
