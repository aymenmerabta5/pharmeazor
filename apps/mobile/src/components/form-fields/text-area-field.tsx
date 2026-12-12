import * as React from "react";
import { View, type TextInputProps } from "react-native";
import { Textarea } from "@/components/ui/textarea";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { firstFormError, FieldMessages } from "./native-field";

export interface TextAreaFieldProps {
  accessibilityLabel?: string;
  autoCapitalize?: TextInputProps["autoCapitalize"];
  className?: string;
  description?: string;
  disabled?: boolean;
  /** Web-shaped single resolved error; prefer `errors` in TanStack screens. */
  error?: string | React.ReactNode;
  errors?: readonly unknown[];
  inputClassName?: string;
  keyboardType?: TextInputProps["keyboardType"];
  label?: string;
  maxLength?: number;
  nativeID?: string;
  onBlur(): void;
  onChange(value: string): void;
  placeholder?: string;
  value: string;
}

/**
 * Native counterpart of the web `TextAreaField`: labelled multiline
 * input on the `Textarea` primitive (minimum height, top-aligned,
 * never the clipped single-line height an `Input` would impose),
 * with the same description / real-first-error messages as the web.
 */
export function TextAreaField({
  accessibilityLabel,
  autoCapitalize,
  className,
  description,
  disabled,
  error: errorProp,
  errors = [],
  inputClassName,
  keyboardType,
  label,
  maxLength,
  nativeID,
  onBlur,
  onChange,
  placeholder,
  value,
}: TextAreaFieldProps): React.JSX.Element {
  const error = errorProp ?? firstFormError(errors);
  const resolvedLabel = accessibilityLabel ?? label ?? "";
  return (
    <View className={cn("gap-2", className)}>
      {label ? <Text className="text-sm font-medium">{label}</Text> : null}
      <Textarea
        nativeID={nativeID}
        accessibilityLabel={resolvedLabel}
        value={value}
        onChangeText={onChange}
        onBlur={onBlur}
        editable={!disabled}
        maxLength={maxLength}
        placeholder={placeholder}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
        invalid={Boolean(error)}
        className={inputClassName}
      />
      <FieldMessages description={description} error={error ?? undefined} />
    </View>
  );
}
