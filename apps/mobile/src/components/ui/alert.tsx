import * as React from "react";
import { View } from "react-native";
import { tv, type VariantProps } from "tailwind-variants";
import { cn } from "@/lib/utils";
import { Text, TextClassContext } from "./text";

const alertVariants = tv({
  base: "relative flex w-full flex-col gap-1 rounded-lg border px-4 py-3.5",
  variants: {
    variant: {
      default: "border-border bg-muted/50",
      destructive: "border-destructive/25 bg-destructive/5",
    },
  },
  defaultVariants: { variant: "default" },
});

const alertTextVariants = tv({
  base: "text-sm",
  variants: {
    variant: {
      default: "text-card-foreground",
      destructive: "text-destructive",
    },
  },
  defaultVariants: { variant: "default" },
});

export interface AlertProps
  extends React.ComponentProps<typeof View>, VariantProps<typeof alertVariants> {
  className?: string;
}

export function Alert({ className, variant, children, ...props }: AlertProps): React.JSX.Element {
  return (
    <View className={cn(alertVariants({ variant }), className)} {...props}>
      <TextClassContext.Provider value={alertTextVariants({ variant })}>
        {children}
      </TextClassContext.Provider>
    </View>
  );
}

export function AlertTitle({
  className,
  ...props
}: React.ComponentProps<typeof Text> & { className?: string }): React.JSX.Element {
  return <Text className={cn("font-semibold leading-5 tracking-tight", className)} {...props} />;
}

export function AlertDescription({
  className,
  ...props
}: React.ComponentProps<typeof Text> & { className?: string }): React.JSX.Element {
  return (
    <Text
      className={cn("text-sm leading-6 text-muted-foreground [&_p]:leading-relaxed", className)}
      {...props}
    />
  );
}

export { alertVariants };
