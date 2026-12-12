import type * as React from "react";
import { NativeFormField } from "@/components/form-fields/native-field";
import { PasswordField } from "@/components/form-fields/password-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
interface FieldState {
  state: { value: string; meta: { errors: readonly unknown[] } };
  handleChange(value: string): void;
  handleBlur(): void;
}
export function SettingsField({
  field,
  label,
  secureTextEntry = false,
  placeholder,
  maxLength,
  disabled = false,
}: {
  field: FieldState;
  label: string;
  secureTextEntry?: boolean;
  placeholder?: string;
  maxLength?: number;
  disabled?: boolean;
}): React.JSX.Element {
  // Web settings screens use PasswordField for every password input, so a
  // secure settings field renders the toggle field instead of a plain one.
  if (secureTextEntry) {
    return (
      <PasswordField
        value={field.state.value}
        label={label}
        onChange={field.handleChange}
        onBlur={field.handleBlur}
        errors={field.state.meta.errors}
        placeholder={placeholder}
        maxLength={maxLength}
        disabled={disabled}
      />
    );
  }
  return (
    <NativeFormField
      value={field.state.value}
      label={label}
      onChange={field.handleChange}
      onBlur={field.handleBlur}
      errors={field.state.meta.errors}
      autoCapitalize="sentences"
      placeholder={placeholder}
      maxLength={maxLength}
      disabled={disabled}
    />
  );
}
export function SettingsFeedback({
  error,
  success,
}: {
  error?: string | null;
  success?: string;
}): React.JSX.Element | null {
  return error || success ? (
    <Alert accessibilityRole="alert" variant={error ? "destructive" : "default"}>
      <AlertDescription>{error ?? success}</AlertDescription>
    </Alert>
  ) : null;
}
