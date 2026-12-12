import * as React from "react";
import { Image, Pressable, View } from "react-native";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Text } from "@/components/ui/text";
import { TOPUP_PRESETS, formatManualAmount, formatReceiptSize } from "../model";
import type { ManualPaymentCopy, ManualPaymentFormState } from "../types";

function fieldErrorText(errors: readonly unknown[]): string | null {
  for (const error of errors) {
    if (typeof error === "string" && error.length > 0) return error;
    if (error && typeof error === "object" && "message" in error) {
      const message = (error as { message?: unknown }).message;
      if (typeof message === "string" && message.length > 0) return message;
    }
  }
  return null;
}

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
                    <Text className="text-sm leading-6 text-muted-foreground">
                      {copy.amountHelp}
                    </Text>
                    {invalid ? (
                      <Text accessibilityRole="alert" className="text-sm text-destructive">
                        {fieldErrorText(field.state.meta.errors) ?? copy.amountInvalid}
                      </Text>
                    ) : null}
                  </View>
                );
              }}
            </form.Field>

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
                    <Text className="text-sm leading-6 text-muted-foreground">
                      {copy.receiptHelp}
                    </Text>
                    {invalid ? (
                      <Text accessibilityRole="alert" className="text-sm text-destructive">
                        {fieldErrorText(field.state.meta.errors) ?? copy.receiptInvalid}
                      </Text>
                    ) : null}
                  </View>
                );
              }}
            </form.Field>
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
