import type * as React from "react";
import { View } from "react-native";

/**
 * The answer composition root on mobile.
 *
 * Spacing lives here, not in each block, so the reading order is the only thing
 * the spec decides.
 */
export function AgentAnswerStack({ children }: { children?: React.ReactNode }): React.JSX.Element {
  return <View className="gap-4">{children}</View>;
}
