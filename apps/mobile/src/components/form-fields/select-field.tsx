import * as React from "react";
import { Pressable, View } from "react-native";
import { Check, ChevronDown } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Text } from "@/components/ui/text";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { firstFormError, FieldMessages } from "./native-field";

export interface SelectFieldOption {
  disabled?: boolean;
  label: string;
  value: string;
}

export interface SelectFieldProps {
  /** Screen-reader label when no visible label is rendered (web `sr-only`). */
  accessibilityLabel?: string;
  className?: string;
  description?: string;
  disabled?: boolean;
  /** Web-shaped single resolved error; prefer `errors` in TanStack screens. */
  error?: string | React.ReactNode;
  errors?: readonly unknown[];
  label?: string;
  nativeID?: string;
  onBlur?(): void;
  onChange?(value: string): void;
  /** Web-shaped alias for `onChange`. */
  onValueChange?(value: string): void;
  options: readonly SelectFieldOption[];
  placeholder?: string;
  value?: string;
}

/**
 * Native counterpart of the web `SelectField`: a 44px combobox trigger
 * that opens the app's modal Dialog as a list picker (the mobile idiom
 * instead of a web popover dropdown). Options, value and disabled state
 * match the web field exactly; the trigger exposes combobox semantics
 * (`accessibilityRole="combobox"`, expanded state, selected value text)
 * and each row is a selected radio.
 */
export function SelectField({
  accessibilityLabel,
  className,
  description,
  disabled,
  error: errorProp,
  errors = [],
  label,
  nativeID,
  onBlur,
  onChange,
  onValueChange,
  options,
  placeholder,
  value,
}: SelectFieldProps): React.JSX.Element {
  const [open, setOpen] = React.useState(false);
  const error = errorProp ?? firstFormError(errors);
  const selected = options.find((option) => option.value === value);
  const displayLabel = selected?.label ?? placeholder ?? "";
  const triggerLabel = accessibilityLabel ?? label ?? displayLabel;
  const chevronColor = useResolveClassNames("text-muted-foreground").color;
  const checkColor = useResolveClassNames("text-primary").color;

  const choose = (option: SelectFieldOption) => {
    if (disabled || option.disabled) return;
    (onChange ?? onValueChange)?.(option.value);
    onBlur?.();
    setOpen(false);
  };

  return (
    <View className={cn("gap-2", className)}>
      {label ? <Text className="text-sm font-medium">{label}</Text> : null}
      <Dialog open={open} onOpenChange={setOpen}>
        <Pressable
          nativeID={nativeID}
          accessibilityRole="combobox"
          accessibilityLabel={triggerLabel}
          accessibilityValue={displayLabel ? { text: displayLabel } : undefined}
          accessibilityState={{ disabled: Boolean(disabled), expanded: open }}
          disabled={disabled}
          onPress={() => setOpen(true)}
          className={cn(
            "min-h-11 flex-row items-center justify-between gap-2 rounded-md border border-input bg-card px-3 shadow-control",
            error && "ui-error ui-error:border-destructive",
            disabled && "ui-disabled opacity-50",
          )}
        >
          <Text
            numberOfLines={1}
            className={cn(
              "min-w-0 flex-1 text-[15px]",
              selected ? "text-foreground" : "text-muted-foreground",
            )}
          >
            {displayLabel}
          </Text>
          <ChevronDown size={16} color={chevronColor} />
        </Pressable>
        <DialogContent accessibilityLabel={triggerLabel} className="gap-3">
          <DialogHeader>
            <DialogTitle>{triggerLabel}</DialogTitle>
          </DialogHeader>
          <View className="gap-1">
            {options.map((option) => {
              const isSelected = option.value === value;
              const isDisabled = Boolean(disabled || option.disabled);
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="radio"
                  accessibilityLabel={option.label}
                  accessibilityState={{ selected: isSelected, disabled: isDisabled }}
                  disabled={isDisabled}
                  onPress={() => choose(option)}
                  className={cn(
                    "min-h-11 flex-row items-center justify-between gap-2 rounded-md px-3 active:bg-accent",
                    isDisabled && "ui-disabled opacity-50",
                  )}
                >
                  <Text className={cn("min-w-0 flex-1 text-[15px]", isSelected && "font-medium")}>
                    {option.label}
                  </Text>
                  {isSelected ? <Check size={16} color={checkColor} /> : null}
                </Pressable>
              );
            })}
          </View>
        </DialogContent>
      </Dialog>
      <FieldMessages description={description} error={error ?? undefined} />
    </View>
  );
}
