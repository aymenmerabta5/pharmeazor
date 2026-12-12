"use client";
import type * as React from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { Form } from "@/components/ui/form";
import { useSurfaceTranslations } from "@/lib/translations";
import { totpSecret } from "../totp";
import type { TwoFactorSettings } from "../use-two-factor-settings";

/** The scan, secret and verification step shown while two-factor is pending. */
export function TwoFactorSetupPanel({
  model,
  copy,
  copied,
}: {
  model: TwoFactorSettings;
  copy: (text: string) => Promise<boolean>;
  copied: boolean;
}): React.JSX.Element {
  const t = useSurfaceTranslations("settings");
  const { backupCodes, totpUri, verifyForm } = model;
  const secret = totpUri ? totpSecret(totpUri) : null;
  return (
    <verifyForm.AppForm>
      <Form form={verifyForm} className="flex flex-col gap-4">
        <p className="max-w-[65ch] text-sm text-muted-foreground">
          {t("twoFactor.scanDescription")}
        </p>
        {secret ? (
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 break-all rounded-md border bg-muted/40 px-3 py-2 font-mono text-xs">
              {secret}
            </code>
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label={t("twoFactor.setupUriLabel")}
              onClick={() => void copy(secret)}
            >
              {copied ? (
                <Check aria-hidden className="size-4" />
              ) : (
                <Copy aria-hidden className="size-4" />
              )}
            </Button>
          </div>
        ) : null}
        <details className="rounded-md border bg-muted/40 p-3">
          <summary className="cursor-pointer text-sm font-medium">
            {t("twoFactor.setupUriLabel")}
          </summary>
          <p className="mt-2 break-all font-mono text-xs">{totpUri}</p>
        </details>
        {backupCodes ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium">{t("twoFactor.backupCodesTitle")}</p>
            <pre className="whitespace-pre-wrap rounded-md border bg-muted/40 p-3 font-mono text-xs">
              {backupCodes.join("\n")}
            </pre>
            <p className="max-w-[60ch] text-xs text-muted-foreground">
              {t("twoFactor.backupCodesDescription")}
            </p>
          </div>
        ) : null}
        <FieldGroup>
          <verifyForm.AppField name="code">
            {(field) => (
              <field.OtpField
                label={t("twoFactor.codeLabel")}
                description={t("twoFactor.codeDescription")}
                placeholder="000000"
                required
                length={6}
              />
            )}
          </verifyForm.AppField>
        </FieldGroup>
        <verifyForm.SubmitButton
          className="w-auto self-start"
          pendingLabel={t("twoFactor.verifying")}
        >
          {t("twoFactor.verify")}
        </verifyForm.SubmitButton>
      </Form>
    </verifyForm.AppForm>
  );
}
