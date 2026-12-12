import * as React from "react";
import { TextInput, type TextInputProps } from "react-native";
import { cn } from "@/lib/utils";

export interface InputProps extends TextInputProps {
  className?: string;
  invalid?: boolean;
}

export const Input = React.forwardRef<TextInput, InputProps>(
  ({ className, invalid, ...props }, ref) => {
    return (
      <TextInput
        ref={ref}
        className={cn(
          "flex h-11 w-full rounded-md border border-input bg-card px-3 text-[15px] text-foreground shadow-control placeholder:text-muted-foreground",
          invalid && "ui-error ui-error:border-destructive",
          className,
        )}
        {...props}
      />
    );
  },
);
Input.displayName = "Input";
