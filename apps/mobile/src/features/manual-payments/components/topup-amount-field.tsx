import type * as React from "react";
import { Pressable, View } from "react-native";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Text } from "@/components/ui/text";
import { TOPUP_PRESETS, formatManualAmount } from "../model";
import type { ManualPaymentCopy, ManualPaymentFormState } from "../types";
import { fieldErrorText } from "./field-error";

/** The transferred amount: free text with one-tap presets and its own error. */
export function TopupAmountField({
  copy,
  locale,
  form,
  pending,
}: {
  readonly copy: ManualPaymentCopy;
  readonly locale: string;
  readonly form: ManualPaymentFormState["form"];
  readonly pending: boolean;
}): React.JSX.Element {
  return (
    <form.Field name="amount">
      {(field) => {
        const invalid = field.state.meta.errors.length > 0;
        return (
          <View className="gap-2">
            <Label>{copy.amount}</Label>
            <Input
              value={field.state.value}
              placeholder={copy.amountPlaceholder}
              onChangeText={field.handleChange}
              onBlur={field.handleBlur}
              keyboardType="decimal-pad"
              autoCorrect={false}
              autoComplete="off"
              editable={!pending}
              invalid={invalid}
              accessibilityLabel={copy.amount}
            />
            <View className="flex-row flex-wrap gap-2">
              {TOPUP_PRESETS.map((preset) => (
                <Pressable
                  key={preset}
                  accessibilityRole="button"
                  accessibilityLabel={formatManualAmount(preset, locale)}
                  disabled={pending}
                  onPress={() => field.handleChange(String(preset / 100))}
                  className="min-h-11 items-center justify-center rounded-full border border-border bg-card px-3"
                >
                  <Text className="text-xs font-medium text-muted-foreground">
                    {formatManualAmount(preset, locale)}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text className="text-sm leading-6 text-muted-foreground">{copy.amountHelp}</Text>
            {invalid ? (
              <Text accessibilityRole="alert" className="text-sm text-destructive">
                {fieldErrorText(field.state.meta.errors) ?? copy.amountInvalid}
              </Text>
            ) : null}
          </View>
        );
      }}
    </form.Field>
  );
}
