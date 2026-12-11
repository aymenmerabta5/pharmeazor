import * as React from "react";
import { View } from "react-native";
import { Text } from "@/components/ui/text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { PaymentLinkFormController } from "../types";
export interface PaymentLinkFormViewProps {
  readonly form: PaymentLinkFormController;
  readonly disabled: boolean;
  readonly nameLabel: string;
  readonly planLabel: string;
  readonly submitLabel: string;
}
export function PaymentLinkFormView({
  form,
  disabled,
  nameLabel,
  planLabel,
  submitLabel,
}: PaymentLinkFormViewProps): React.JSX.Element {
  return (
    <View className="gap-4 rounded-xl border border-border/70 bg-muted/20 p-4">
      <form.Field name="name">
        {(field) => (
          <View className="gap-2">
            <Text className="text-sm font-medium">{nameLabel}</Text>
            <Input
              accessibilityLabel={nameLabel}
              value={field.state.value}
              onChangeText={field.handleChange}
              onBlur={field.handleBlur}
            />
          </View>
        )}
      </form.Field>
      <form.Field name="planId">
        {(field) => (
          <View className="gap-2">
            <Text className="text-sm font-medium">{planLabel}</Text>
            {/* The price comes from the plan, so the plan is read only here. */}
            <Input
              accessibilityLabel={planLabel}
              value={field.state.value}
              editable={false}
              onBlur={field.handleBlur}
              autoCapitalize="none"
            />
          </View>
        )}
      </form.Field>
      <form.Subscribe selector={(state) => state.errors}>
        {(errors) =>
          errors.length ? (
            <Text accessibilityRole="alert" className="text-sm text-destructive">
              {String(errors[0])}
            </Text>
          ) : null
        }
      </form.Subscribe>
      <Button
        variant="outline"
        disabled={disabled}
        className="w-full"
        onPress={() => void form.handleSubmit()}
      >
        <Text>{submitLabel}</Text>
      </Button>
    </View>
  );
}
