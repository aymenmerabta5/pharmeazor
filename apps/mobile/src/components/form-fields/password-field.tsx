import * as React from "react";
import { Pressable, View, type TextInputProps } from "react-native";
import { Eye, EyeOff } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { firstFormError, FieldMessages } from "./native-field";

export interface PasswordFieldProps {
  accessibilityLabel?: string;
  autoComplete?: TextInputProps["autoComplete"];
  className?: string;
  description?: string;
  disabled?: boolean;
  /** Web-shaped single resolved error; prefer `errors` in TanStack screens. */
  error?: string | React.ReactNode;
  errors?: readonly unknown[];
  inputClassName?: string;
  label?: string;
  maxLength?: number;
  onBlur(): void;
  onChange(value: string): void;
  placeholder?: string;
  textContentType?: TextInputProps["textContentType"];
  value: string;
}

/**
 * Native counterpart of the web `PasswordField`: a labelled password
 * input with a 44px show/hide toggle. The toggle announces the web
 * strings (`showPassword` / `hidePassword`) and pressed state, and the
 * field reports never carrying `secureTextEntry` from the caller — the
 * toggle alone drives it, starting hidden exactly like the web field.
 */
export function PasswordField({
  accessibilityLabel,
  autoComplete,
  className,
  description,
  disabled,
  error: errorProp,
  errors = [],
  inputClassName,
  label,
  maxLength,
  onBlur,
  onChange,
  placeholder,
  textContentType,
  value,
}: PasswordFieldProps): React.JSX.Element {
  const common = useTranslations("common");
  const [show, setShow] = React.useState(false);
  const [focused, setFocused] = React.useState(false);
  const error = errorProp ?? firstFormError(errors);
  const iconColor = useResolveClassNames("text-muted-foreground").color;
  const resolvedLabel = accessibilityLabel ?? label ?? "";
  const toggleLabel = show ? common("hidePassword") : common("showPassword");
  return (
    <View className={cn("gap-2", className)}>
      {label ? <Text className="text-sm font-medium">{label}</Text> : null}
      <View
        className={cn(
          "flex-row items-center rounded-md border border-input bg-card shadow-control",
          focused && "border-ring",
          error && "ui-error ui-error:border-destructive",
          disabled && "ui-disabled opacity-50",
        )}
      >
        <Input
          accessibilityLabel={resolvedLabel}
          value={value}
          onChangeText={onChange}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            onBlur();
          }}
          secureTextEntry={!show}
          editable={!disabled}
          maxLength={maxLength}
          placeholder={placeholder}
          autoCapitalize="none"
          autoComplete={autoComplete}
          textContentType={textContentType}
          invalid={Boolean(error)}
          className={cn("min-w-0 flex-1 border-0 bg-transparent shadow-none", inputClassName)}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={toggleLabel}
          accessibilityState={{ selected: show, disabled: Boolean(disabled) }}
          disabled={disabled}
          hitSlop={4}
          onPress={() => setShow((visible) => !visible)}
          className="size-11 shrink-0 items-center justify-center rounded-md active:bg-accent"
        >
          {show ? <EyeOff size={18} color={iconColor} /> : <Eye size={18} color={iconColor} />}
        </Pressable>
      </View>
      <FieldMessages description={description} error={error ?? undefined} />
    </View>
  );
}
