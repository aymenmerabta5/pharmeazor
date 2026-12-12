import * as React from "react";
import { useForm as useAppForm, useStore } from "@tanstack/react-form";
import * as DocumentPicker from "expo-document-picker";
import { useAuthOwnedEffect } from "@/hooks/use-auth-owned-effect";
import { useTranslations } from "@/lib/i18n";
import {
  MANUAL_RECEIPT_TYPES,
  manualAmountMinor,
  manualPaymentFingerprint,
  type ManualReceiptAsset,
} from "./model";
import type { ManualSummary } from "./types";
import { secureManualRequestKey, useSubmitManualPayment } from "./mutations";
import { createManualPaymentSchema } from "./schema";

/**
 * The top-up form.
 *
 * A receipt buys credit, not a plan: the customer states the amount they
 * transferred and the balance is credited once an operator confirms it. The
 * submission key stays stable for one unchanged payload, so a retry after a
 * dropped response cannot create a second top-up.
 */
export function useManualPaymentForm(summary: ManualSummary | undefined) {
  const t = useTranslations("billing");
  const mutation = useSubmitManualPayment();
  const captureOwner = useAuthOwnedEffect();
  const busy = React.useRef(false);
  const attempt = React.useRef<{ fingerprint: string; requestKey: string } | null>(null);

  const form = useAppForm({
    defaultValues: {
      amount: "",
      method: summary?.allowedMethods[0] ?? "",
      reference: "",
      receipt: null as ManualReceiptAsset | null,
    },
    validators: {
      onSubmit: createManualPaymentSchema({
        amount: t("manualAmountInvalid"),
        receipt: t("manualReceiptInvalid"),
      }),
    },
    onSubmit: async ({ value }) => {
      if (busy.current || !summary?.enabled) return;
      const receipt = value.receipt;
      const amountMinor = manualAmountMinor(value.amount);
      if (!receipt || amountMinor === null) return;
      const isCurrent = captureOwner();
      if (!isCurrent()) return;
      busy.current = true;
      const fingerprint = manualPaymentFingerprint({
        amountMinor,
        method: value.method,
        reference: value.reference.trim(),
        receipt,
      });
      if (attempt.current?.fingerprint !== fingerprint)
        attempt.current = { fingerprint, requestKey: secureManualRequestKey() };
      try {
        const result = await mutation.submit({
          amountMinor,
          requestKey: attempt.current.requestKey,
          method: value.method,
          reference: value.reference.trim() || undefined,
          receipt,
        });
        if (result.status !== "success" || !isCurrent() || !result.isCurrent()) return;
        attempt.current = null;
        form.reset({
          amount: "",
          method: value.method,
          reference: "",
          receipt: null,
        });
      } catch {
        /* Mutation owns the error; keep the form and retry key. */
      } finally {
        busy.current = false;
      }
    },
  });

  // The form mounts before the summary arrives: once the methods are known,
  // an empty or stale method follows the rail's first allowed method.
  const methods = summary?.allowedMethods;
  React.useEffect(() => {
    if (!methods || methods.length === 0) return;
    const current = form.getFieldValue("method");
    if (!current || !methods.includes(current)) void form.setFieldValue("method", methods[0]);
  }, [form, methods]);

  const receipt = useStore(form.store, (state) => state.values.receipt);

  const pickReceipt = React.useCallback(async () => {
    const result = await DocumentPicker.getDocumentAsync({
      type: [...MANUAL_RECEIPT_TYPES],
      multiple: false,
      copyToCacheDirectory: true,
    });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];
    const picked: ManualReceiptAsset = {
      name: asset.name,
      size: asset.size ?? 0,
      mimeType: asset.mimeType ?? "",
      uri: asset.uri,
      lastModified: asset.lastModified,
      ...(asset.base64 ? { base64: asset.base64 } : {}),
    };
    void form.setFieldValue("receipt", picked);
  }, [form]);

  const removeReceipt = React.useCallback(() => {
    void form.setFieldValue("receipt", null);
  }, [form]);

  return {
    form,
    enabled: summary?.enabled ?? false,
    receiverInstructions: summary?.receiverInstructions ?? "",
    methods: summary?.allowedMethods ?? [],
    receipt,
    pickReceipt,
    removeReceipt,
    error: mutation.error ? t("manualSubmitFailed") : null,
    submitted: mutation.isSuccess,
  };
}
