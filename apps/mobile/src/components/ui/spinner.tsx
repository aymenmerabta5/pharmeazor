import * as React from "react";
import { ActivityIndicator, View } from "react-native";
import { cn } from "@/lib/utils";

export interface SpinnerProps extends React.ComponentProps<typeof ActivityIndicator> {
  className?: string;
  label?: string;
}

export function Spinner({
  className,
  label = "Loading",
  accessibilityLabel,
  colorClassName,
  ...props
}: SpinnerProps): React.JSX.Element {
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel ?? label}
      className={cn("items-center justify-center", className)}
    >
      <ActivityIndicator colorClassName={cn("text-primary", colorClassName)} {...props} />
    </View>
  );
}
