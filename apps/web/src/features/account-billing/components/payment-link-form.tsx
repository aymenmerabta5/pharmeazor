"use client";
import type * as React from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Form } from "@/components/ui/form";
import { useSurfaceTranslations } from "@/lib/translations";
import type { PaymentLinkFormState } from "../use-payment-link-form";

export interface PaymentLinkPlanOption {
  label: string;
  value: string;
}

/**
 * The payment-link fields.
 *
 * Presentational only: the workflow hook owns the form and the mutation,
 * this view renders the name and plan fields, the failure, and the created
 * link once the rail answers.
 */
export function PaymentLinkFormView({
  state,
  planOptions,
  disabled,
}: {
  state: PaymentLinkFormState;
  planOptions: readonly PaymentLinkPlanOption[];
  disabled: boolean;
}): React.JSX.Element {
  const t = useSurfaceTranslations("billing");
  const checkout = useSurfaceTranslations("checkout");
  const common = useSurfaceTranslations("common");
  const { form, error, resultUrl } = state;
  return (
    <form.AppForm>
      <Form form={form} className="flex flex-col gap-4">
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(pending) => (
            <div className="grid gap-4 sm:grid-cols-2">
              <form.AppField name="name">
                {(field) => (
                  <field.TextField
                    label={t("paymentLinkName")}
                    maxLength={120}
                    disabled={disabled || pending}
                  />
                )}
              </form.AppField>
              <form.AppField name="planId">
                {(field) => (
                  <field.SelectField
                    label={checkout("plan")}
                    options={planOptions}
                    disabled={disabled || pending}
                  />
                )}
              </form.AppField>
            </div>
          )}
        </form.Subscribe>
        {error ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {resultUrl ? (
          <Alert role="status">
            <AlertDescription>
              <a
                href={resultUrl}
                target="_blank"
                rel="noreferrer"
                className="break-all font-medium underline underline-offset-4"
              >
                {resultUrl}
              </a>
            </AlertDescription>
          </Alert>
        ) : null}
        <div>
          <form.SubmitButton pendingLabel={common("loading")} disabled={disabled}>
            {t("createPaymentLink")}
          </form.SubmitButton>
        </div>
      </Form>
    </form.AppForm>
  );
}
