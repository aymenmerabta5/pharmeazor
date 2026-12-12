import type * as React from "react";
import { View } from "react-native";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Text } from "@/components/ui/text";
import type { ManualPaymentCopy, ManualPaymentFormState } from "../types";
import { TopupAmountField } from "./topup-amount-field";
import { TopupReceiptField } from "./topup-receipt-field";

/**
 * The transfer top-up fields: amount, method, reference and the receipt.
 *
 * Mirrors the web form: the amount is free text with one-tap presets, the
 * method comes from the rail's allowed methods, and the receipt is picked
 * from the device and previewed before it is sent.
 */
export function ManualTopupForm({
  copy,
  locale,
  state,
}: {
  readonly copy: ManualPaymentCopy;
  readonly locale: string;
  readonly state: ManualPaymentFormState;
}): React.JSX.Element {
  const { form, methods, receipt, pickReceipt, removeReceipt, error, submitted } = state;
  return (
    <View className="gap-4">
      <form.Subscribe selector={(formState) => formState.isSubmitting}>
        {(pending) => (
          <>
            <TopupAmountField copy={copy} locale={locale} form={form} pending={pending} />

            {methods.length > 0 ? (
              <form.Field name="method">
                {(field) => (
                  <View className="gap-2">
                    <Label>{copy.method}</Label>
                    <Tabs
                      value={field.state.value}
                      onValueChange={(value) => field.handleChange(value)}
                    >
                      <TabsList className="flex-wrap justify-start self-start">
                        {methods.map((method) => (
                          <TabsTrigger
                            key={method}
                            value={method}
                            disabled={pending}
                            accessibilityLabel={method}
                          >
                            {method}
                          </TabsTrigger>
                        ))}
                      </TabsList>
                    </Tabs>
                  </View>
                )}
              </form.Field>
            ) : null}

            <form.Field name="reference">
              {(field) => (
                <View className="gap-2">
                  <Label>{copy.reference}</Label>
                  <Input
                    value={field.state.value}
                    onChangeText={field.handleChange}
                    onBlur={field.handleBlur}
                    maxLength={160}
                    editable={!pending}
                    accessibilityLabel={copy.reference}
                  />
                </View>
              )}
            </form.Field>

            <TopupReceiptField
              copy={copy}
              form={form}
              pending={pending}
              receipt={receipt}
              pickReceipt={pickReceipt}
              removeReceipt={removeReceipt}
            />
          </>
        )}
      </form.Subscribe>

      {error ? (
        <Alert variant="destructive" accessibilityRole="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {submitted ? (
        <Alert accessibilityRole="alert">
          <AlertDescription>{copy.submitted}</AlertDescription>
        </Alert>
      ) : null}

      <form.Subscribe selector={(formState) => formState.isSubmitting}>
        {(pending) => (
          <Button isLoading={pending} disabled={pending} onPress={() => void form.handleSubmit()}>
            <Text>{pending ? copy.submitting : copy.submit}</Text>
          </Button>
        )}
      </form.Subscribe>
    </View>
  );
}
