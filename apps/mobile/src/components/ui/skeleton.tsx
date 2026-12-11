import * as React from "react";
import { AccessibilityInfo, View } from "react-native";
import { cn } from "@/lib/utils";

export function Skeleton({
  className,
  ...props
}: React.ComponentProps<typeof View> & { className?: string }): React.JSX.Element {
  const [reduceMotion, setReduceMotion] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (active) setReduceMotion(enabled);
    });
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  return (
    <View
      className={cn("bg-muted rounded-md", !reduceMotion && "animate-pulse", className)}
      {...props}
    />
  );
}
