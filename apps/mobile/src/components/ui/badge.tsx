import * as React from "react";
import { View } from "react-native";
import { tv, type VariantProps } from "tailwind-variants";
import { cn } from "@/lib/utils";
import { Text, TextClassContext } from "./text";

const badgeVariants = tv({
  base: "inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5",
  variants: {
    variant: {
      default: "border-primary/15 bg-primary/10",
      secondary: "border-transparent bg-secondary",
      destructive: "border-destructive/20 bg-destructive/10",
      outline: "border-border bg-card",
    },
  },
  defaultVariants: { variant: "default" },
});

const badgeTextVariants = tv({
  base: "text-xs font-medium leading-5",
  variants: {
    variant: {
      default: "text-primary",
      secondary: "text-secondary-foreground",
      destructive: "text-destructive",
      outline: "text-muted-foreground",
    },
  },
  defaultVariants: { variant: "default" },
});

export interface BadgeProps
  extends React.ComponentProps<typeof View>, VariantProps<typeof badgeVariants> {
  className?: string;
  textClassName?: string;
  children?: React.ReactNode;
}

export function Badge({
  className,
  textClassName,
  variant,
  children,
  ...props
}: BadgeProps): React.JSX.Element {
  const isString = typeof children === "string";
  return (
    <View className={cn(badgeVariants({ variant }), className)} {...props}>
      <TextClassContext.Provider value={badgeTextVariants({ variant })}>
        {isString ? <Text className={textClassName}>{children}</Text> : children}
      </TextClassContext.Provider>
    </View>
  );
}

export { badgeVariants, badgeTextVariants };
