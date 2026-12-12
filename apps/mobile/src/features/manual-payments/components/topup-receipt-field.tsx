import type * as React from "react";
import { Image, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Text } from "@/components/ui/text";
import { formatReceiptSize } from "../model";
import type { ManualPaymentCopy, ManualPaymentFormState } from "../types";
import { fieldErrorText } from "./field-error";

/** The receipt: picked from the device, previewed, removable before it is sent. */
export function TopupReceiptField({
  copy,
  form,
  pending,
  receipt,
  pickReceipt,
  removeReceipt,
}: {
  readonly copy: ManualPaymentCopy;
  readonly form: ManualPaymentFormState["form"];
  readonly pending: boolean;
  readonly receipt: ManualPaymentFormState["receipt"];
  readonly pickReceipt: ManualPaymentFormState["pickReceipt"];
  readonly removeReceipt: ManualPaymentFormState["removeReceipt"];
}): React.JSX.Element {
  return (
    <form.Field name="receipt">
      {(field) => {
        const invalid = field.state.meta.errors.length > 0;
        return (
          <View className="gap-2">
            <Label>{copy.receipt}</Label>
            {receipt ? (
              <View className="gap-3 rounded-xl border border-border/70 bg-muted/30 px-4 py-3">
                {receipt.mimeType.startsWith("image/") ? (
                  <Image
                    source={{ uri: receipt.uri }}
                    accessibilityLabel={copy.receipt}
                    resizeMode="contain"
                    className="h-40 w-full rounded-lg"
                  />
                ) : null}
                <View className="gap-1">
                  <Text className="text-sm font-medium" numberOfLines={1}>
                    {receipt.name}
                  </Text>
                  <Text className="text-xs text-muted-foreground">
                    {formatReceiptSize(receipt.size)}
                  </Text>
                </View>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={pending}
                  accessibilityLabel={copy.removeReceipt}
                  onPress={removeReceipt}
                >
                  <Text>{copy.removeReceipt}</Text>
                </Button>
              </View>
            ) : (
              <Button
                variant="outline"
                disabled={pending}
                accessibilityLabel={copy.receipt}
                onPress={() => void pickReceipt()}
              >
                <Text>{copy.receipt}</Text>
              </Button>
            )}
            <Text className="text-sm leading-6 text-muted-foreground">{copy.receiptHelp}</Text>
            {invalid ? (
              <Text accessibilityRole="alert" className="text-sm text-destructive">
                {fieldErrorText(field.state.meta.errors) ?? copy.receiptInvalid}
              </Text>
            ) : null}
          </View>
        );
      }}
    </form.Field>
  );
}
