import type * as React from "react";
import { View, type TextInput, type TextInputProps } from "react-native";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
function firstFormError(errors: readonly unknown[]): string | null {
  for (const error of errors) {
    if (typeof error === "string" && error) return error;
    if (
      error &&
      typeof error === "object" &&
      "message" in error &&
      typeof error.message === "string"
    )
      return error.message;
  }
  return null;
}
export { firstFormError };

/**
 * The description/error pair every native field renders under its control,
 * matching the web `FieldMessages`: a muted description, then the first
 * form error as an alert. Accepts either the TanStack `errors` array used
 * across mobile screens or a single resolved `error` (web-shaped call
 * sites), showing the real message rather than a caller-hardcoded one.
 */
export function FieldMessages({
  description,
  error,
  errors,
}: {
  description?: string;
  error?: string | React.ReactNode;
  errors?: readonly unknown[];
}): React.JSX.Element | null {
  const resolved = error ?? (errors ? firstFormError(errors) : null);
  if (!description && !resolved) return null;
  return (
    <>
      {description ? <Text className="text-xs text-muted-foreground">{description}</Text> : null}
      {resolved ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {resolved}
        </Text>
      ) : null}
    </>
  );
}

export interface NativeFormFieldProps {
  label: string;
  value: string;
  onChange(value: string): void;
  onBlur(): void;
  errors?: readonly unknown[];
  /** Web-shaped alternative to `errors`: a single resolved message. */
  error?: string | React.ReactNode;
  secureTextEntry?: boolean;
  disabled?: boolean;
  maxLength?: number;
  description?: string;
  placeholder?: string;
  keyboardType?: TextInputProps["keyboardType"];
  autoCapitalize?: TextInputProps["autoCapitalize"];
  autoComplete?: TextInputProps["autoComplete"];
  textContentType?: TextInputProps["textContentType"];
  inputClassName?: string;
  inputRef?: React.Ref<TextInput>;
}
export function NativeFormField({
  label,
  value,
  onChange,
  onBlur,
  errors = [],
  error: errorProp,
  secureTextEntry,
  disabled,
  maxLength,
  description,
  placeholder,
  keyboardType,
  autoCapitalize,
  autoComplete,
  textContentType,
  inputClassName,
  inputRef,
}: NativeFormFieldProps): React.JSX.Element {
  const error = errorProp ?? firstFormError(errors);
  return (
    <View className="gap-2">
      <Text className="text-sm font-medium">{label}</Text>
      <Input
        ref={inputRef}
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        onBlur={onBlur}
        secureTextEntry={secureTextEntry}
        editable={!disabled}
        maxLength={maxLength}
        placeholder={placeholder}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
        autoComplete={autoComplete}
        textContentType={textContentType}
        invalid={Boolean(error)}
        className={inputClassName}
      />
      <FieldMessages description={description} error={error ?? undefined} />
    </View>
  );
}
