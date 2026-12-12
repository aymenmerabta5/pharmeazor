import * as React from "react";
import { TextInput, type TextInputProps } from "react-native";
import { cn } from "@/lib/utils";

export interface TextareaProps extends TextInputProps {
  className?: string;
  invalid?: boolean;
}

/**
 * Multiline counterpart of `Input`, following the web `Textarea` sizing:
 * a minimum height tall enough for several lines (never a clipped
 * single-line `h-11`), growing content scrolls inside the field.
 */
export const Textarea = React.forwardRef<TextInput, TextareaProps>(
  ({ className, invalid, multiline = true, textAlignVertical = "top", ...props }, ref) => {
    return (
      <TextInput
        ref={ref}
        multiline={multiline}
        textAlignVertical={textAlignVertical}
        className={cn(
          "flex min-h-28 w-full rounded-md border border-input bg-card px-3 py-2.5 text-[15px] leading-6 text-foreground shadow-control placeholder:text-muted-foreground",
          invalid && "ui-error ui-error:border-destructive",
          className,
        )}
        {...props}
      />
    );
  },
);
Textarea.displayName = "Textarea";
