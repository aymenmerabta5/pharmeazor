import * as React from "react";
import { Pressable } from "react-native";
import { Check } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { cn } from "@/lib/utils";

export interface CheckboxProps extends Omit<React.ComponentProps<typeof Pressable>, "children"> {
  className?: string;
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
}

export function Checkbox({
  className,
  checked,
  defaultChecked = false,
  onCheckedChange,
  disabled,
  accessibilityState,
  onPress,
  ...props
}: CheckboxProps): React.JSX.Element {
  const [uncontrolled, setUncontrolled] = React.useState(defaultChecked);
  const isChecked = checked ?? uncontrolled;
  const isDisabled = disabled === true;
  const checkColor = useResolveClassNames("text-primary-foreground").color;

  return (
    <Pressable
      {...props}
      accessibilityRole="checkbox"
      accessibilityState={{ ...accessibilityState, checked: isChecked, disabled: isDisabled }}
      disabled={isDisabled}
      hitSlop={12}
      onPress={(event) => {
        if (checked === undefined) setUncontrolled(!isChecked);
        onCheckedChange?.(!isChecked);
        onPress?.(event);
      }}
      className={cn(
        "mt-0.5 size-5 shrink-0 items-center justify-center rounded-sm border border-input bg-card shadow-control",
        isChecked && "border-primary bg-primary",
        isDisabled && "opacity-50",
        className,
      )}
    >
      {isChecked ? <Check aria-hidden size={14} strokeWidth={3} color={checkColor} /> : null}
    </Pressable>
  );
}
