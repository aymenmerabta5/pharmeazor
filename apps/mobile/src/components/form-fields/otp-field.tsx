import * as React from "react";
import { View } from "react-native";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { firstFormError, FieldMessages } from "./native-field";

export interface OtpFieldProps {
  accessibilityLabel?: string;
  autoFocus?: boolean;
  className?: string;
  description?: string;
  disabled?: boolean;
  /** Web-shaped single resolved error; prefer `errors` in TanStack screens. */
  error?: string | React.ReactNode;
  errors?: readonly unknown[];
  inputClassName?: string;
  label?: string;
  /** Digits to render; defaults to the web field's 6. */
  length?: number;
  /** Restrict to digits (web `pattern="[0-9]*"`); set false for backup codes. */
  numeric?: boolean;
  onBlur?(): void;
  onChange?(value: string): void;
  /** Web-shaped alias for `onChange`. */
  onValueChange?(value: string): void;
  value?: string;
}

/**
 * Native counterpart of the web `OtpField`: segmented digit boxes over a
 * single real text input. The boxes are presentation only
 * (`accessibilityElementsHidden`); the one input carries the label,
 * receives the keyboard and one-time-code autofill, and paste arrives
 * through `onChangeText`, where it is sanitized and truncated to
 * `length` so a pasted code fills every box at once.
 */
export function OtpField({
  accessibilityLabel,
  autoFocus,
  className,
  description,
  disabled,
  error: errorProp,
  errors = [],
  inputClassName,
  label,
  length = 6,
  numeric = true,
  onBlur,
  onChange,
  onValueChange,
  value = "",
}: OtpFieldProps): React.JSX.Element {
  const [focused, setFocused] = React.useState(false);
  const error = errorProp ?? firstFormError(errors);
  const invalid = Boolean(error);
  const resolvedLabel = accessibilityLabel ?? label ?? "";
  const activeIndex = Math.min(value.length, length - 1);

  const handleChange = (next: string) => {
    const sanitized = (numeric ? next.replace(/[^0-9]/g, "") : next).slice(0, length);
    (onChange ?? onValueChange)?.(sanitized);
  };

  return (
    <View className={cn("gap-2", className)}>
      {label ? <Text className="text-sm font-medium">{label}</Text> : null}
      <View className="relative">
        <View accessibilityElementsHidden className="flex-row gap-2">
          {Array.from({ length }, (_, index) => (
            <View
              key={index}
              className={cn(
                "h-12 min-w-11 flex-1 items-center justify-center rounded-md border border-input bg-card shadow-control",
                focused && index === activeIndex && !disabled && "border-ring",
                invalid && "ui-error ui-error:border-destructive",
                disabled && "ui-disabled opacity-50",
              )}
            >
              <Text className="text-base font-semibold">{value[index] ?? ""}</Text>
            </View>
          ))}
        </View>
        <Input
          accessibilityLabel={resolvedLabel}
          value={value}
          onChangeText={handleChange}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            onBlur?.();
          }}
          editable={!disabled}
          maxLength={length}
          keyboardType={numeric ? "number-pad" : "default"}
          autoCapitalize="none"
          autoComplete="sms-otp"
          textContentType="oneTimeCode"
          autoFocus={autoFocus}
          style={{ color: "transparent" }}
          className={cn(
            "absolute inset-0 h-full border-transparent bg-transparent opacity-0 shadow-none",
            inputClassName,
          )}
        />
      </View>
      <FieldMessages description={description} error={error ?? undefined} />
    </View>
  );
}
