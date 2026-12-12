"use client";
import type * as React from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { Form } from "@/components/ui/form";
import { useSurfaceTranslations } from "@/lib/translations";
import type { TwoFactorSettings } from "../use-two-factor-settings";
import { TwoFactorSetupPanel } from "./two-factor-setup-panel";

export function TwoFactorView({
  model,
  copy,
  copied,
}: {
  model: TwoFactorSettings;
  copy: (text: string) => Promise<boolean>;
  copied: boolean;
}): React.JSX.Element {
  const t = useSurfaceTranslations("settings");
  const { disableForm, enabled, enableForm, error, totpUri } = model;
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle as="h2">{t("twoFactor.title")}</CardTitle>
          <Badge variant={enabled ? "secondary" : "outline"}>
            {enabled ? t("twoFactor.enabled") : t("twoFactor.disabled")}
          </Badge>
        </div>
        <CardDescription className="max-w-[65ch]">{t("twoFactor.description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {error ? (
          <Alert variant="destructive">
            <AlertTitle>{t("twoFactor.errorTitle")}</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {enabled ? (
          <disableForm.AppForm>
            <Form form={disableForm} className="flex flex-col gap-4">
              <p className="max-w-[65ch] text-sm text-muted-foreground">
                {t("twoFactor.enabledDescription")}
              </p>
              <FieldGroup>
                <disableForm.AppField name="password">
                  {(field) => (
                    <field.PasswordField
                      label={t("twoFactor.passwordLabel")}
                      autoComplete="current-password"
                      required
                    />
                  )}
                </disableForm.AppField>
              </FieldGroup>
              <disableForm.SubmitButton
                className="w-auto self-start"
                variant="destructive"
                pendingLabel={t("twoFactor.disabling")}
              >
                {t("twoFactor.disable")}
              </disableForm.SubmitButton>
            </Form>
          </disableForm.AppForm>
        ) : !totpUri ? (
          <enableForm.AppForm>
            <Form form={enableForm} className="flex flex-col gap-4">
              <p className="max-w-[65ch] text-sm text-muted-foreground">
                {t("twoFactor.enableDescription")}
              </p>
              <FieldGroup>
                <enableForm.AppField name="password">
                  {(field) => (
                    <field.PasswordField
                      label={t("twoFactor.passwordLabel")}
                      autoComplete="current-password"
                      required
                    />
                  )}
                </enableForm.AppField>
              </FieldGroup>
              <enableForm.SubmitButton
                className="w-auto self-start"
                pendingLabel={t("twoFactor.preparing")}
              >
                {t("twoFactor.enable")}
              </enableForm.SubmitButton>
            </Form>
          </enableForm.AppForm>
        ) : (
          <TwoFactorSetupPanel model={model} copy={copy} copied={copied} />
        )}
      </CardContent>
    </Card>
  );
}
