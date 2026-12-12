import * as React from "react";
import { View } from "react-native";
import { Text, TextClassContext } from "./text";
import { cn } from "@/lib/utils";

export function Card({
  className,
  ...props
}: React.ComponentProps<typeof View> & { className?: string }) {
  return (
    <TextClassContext.Provider value="text-card-foreground">
      <View
        className={cn(
          "flex flex-col rounded-lg border border-border bg-card shadow-surface",
          className,
        )}
        {...props}
      />
    </TextClassContext.Provider>
  );
}

export function CardHeader({
  className,
  ...props
}: React.ComponentProps<typeof View> & { className?: string }) {
  return <View className={cn("flex flex-col gap-2 p-5 sm:p-6", className)} {...props} />;
}

export function CardTitle({
  className,
  ...props
}: React.ComponentProps<typeof Text> & { className?: string }) {
  return (
    <Text
      role="heading"
      aria-level={3}
      className={cn("text-lg font-semibold leading-tight tracking-tight", className)}
      {...props}
    />
  );
}

export function CardDescription({
  className,
  ...props
}: React.ComponentProps<typeof Text> & { className?: string }) {
  return <Text className={cn("text-muted-foreground text-sm leading-6", className)} {...props} />;
}

export function CardContent({
  className,
  ...props
}: React.ComponentProps<typeof View> & { className?: string }) {
  return <View className={cn("p-5 pt-0", className)} {...props} />;
}

export function CardFooter({
  className,
  ...props
}: React.ComponentProps<typeof View> & { className?: string }) {
  return (
    <View
      className={cn("flex flex-row flex-wrap items-center gap-3 p-5 pt-0", className)}
      {...props}
    />
  );
}
