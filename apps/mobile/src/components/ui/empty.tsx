import * as React from "react";
import { View } from "react-native";
import { tv, type VariantProps } from "tailwind-variants";
import { cn } from "@/lib/utils";
import { Text } from "./text";

export function Empty({
  className,
  ...props
}: React.ComponentProps<typeof View> & { className?: string }): React.JSX.Element {
  return (
    <View
      className={cn(
        "flex min-w-0 flex-1 flex-col items-center justify-center gap-5 rounded-lg border border-border bg-card px-6 py-10 text-center",
        className,
      )}
      {...props}
    />
  );
}

export function EmptyHeader({
  className,
  ...props
}: React.ComponentProps<typeof View> & { className?: string }): React.JSX.Element {
  return (
    <View
      className={cn("flex max-w-sm flex-col items-center gap-2 text-center", className)}
      {...props}
    />
  );
}

const emptyMediaVariants = tv({
  base: "mb-1 flex shrink-0 items-center justify-center",
  variants: {
    variant: {
      default: "bg-transparent",
      icon: "size-12 rounded-lg border border-border bg-muted/60 text-muted-foreground",
    },
  },
  defaultVariants: { variant: "default" },
});

export interface EmptyMediaProps
  extends React.ComponentProps<typeof View>, VariantProps<typeof emptyMediaVariants> {
  className?: string;
}

export function EmptyMedia({ className, variant, ...props }: EmptyMediaProps): React.JSX.Element {
  return <View className={cn(emptyMediaVariants({ variant }), className)} {...props} />;
}

export function EmptyTitle({
  className,
  ...props
}: React.ComponentProps<typeof Text> & { className?: string }): React.JSX.Element {
  return (
    <Text
      className={cn("text-lg font-semibold leading-snug tracking-tight", className)}
      {...props}
    />
  );
}

export function EmptyDescription({
  className,
  ...props
}: React.ComponentProps<typeof Text> & { className?: string }): React.JSX.Element {
  return <Text className={cn("text-sm leading-6 text-muted-foreground", className)} {...props} />;
}

export function EmptyContent({
  className,
  ...props
}: React.ComponentProps<typeof View> & { className?: string }): React.JSX.Element {
  return (
    <View
      className={cn("flex w-full max-w-sm min-w-0 flex-col items-center gap-4 text-sm", className)}
      {...props}
    />
  );
}
