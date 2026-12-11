import type * as React from "react";
import { View, type TextInputProps } from "react-native";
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
export interface NativeFormFieldProps {
  label: string;
  value: string;
  onChange(value: string): void;
  onBlur(): void;
  errors: readonly unknown[];
  secureTextEntry?: boolean;
  disabled?: boolean;
  maxLength?: number;
  description?: string;
  placeholder?: string;
  keyboardType?: TextInputProps["keyboardType"];
  autoCapitalize?: TextInputProps["autoCapitalize"];
  inputClassName?: string;
}
export function NativeFormField({
  label,
  value,
  onChange,
  onBlur,
  errors,
  secureTextEntry,
  disabled,
  maxLength,
  description,
  placeholder,
  keyboardType,
  autoCapitalize,
  inputClassName,
}: NativeFormFieldProps): React.JSX.Element {
  const error = firstFormError(errors);
  return (
    <View className="gap-2">
      <Text className="text-sm font-medium">{label}</Text>
      <Input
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
        invalid={Boolean(error)}
        className={inputClassName}
      />
      {description ? <Text className="text-xs text-muted-foreground">{description}</Text> : null}
      {error ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {error}
        </Text>
      ) : null}
    </View>
  );
}
