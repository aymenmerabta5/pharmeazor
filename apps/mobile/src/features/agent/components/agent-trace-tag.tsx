import type * as React from "react";
import { Text } from "@/components/ui/text";

/** The small uppercase label that names what a trace step is. */
export function AgentTraceTag({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <Text className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
      {children}
    </Text>
  );
}
