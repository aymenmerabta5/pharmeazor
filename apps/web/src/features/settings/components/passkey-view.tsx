"use client";
import * as React from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Form } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { useSurfaceTranslations } from "@/lib/translations";
import type { PasskeyManagement } from "../use-passkey-management";

export function PasskeyView({
  model,
  children,
}: {
  model: PasskeyManagement;
  children: React.ReactNode;
}): React.JSX.Element {
  const t = useSurfaceTranslations("settings");
  const common = useSurfaceTranslations("common");
  const { form } = model;
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle as="h2">{t("passkeys.title")}</CardTitle>
          {model.readSucceeded || model.passkeys.length > 0 ? (
            <Badge variant="secondary">{model.passkeys.length}</Badge>
          ) : null}
        </div>
        <CardDescription className="max-w-[65ch]">{t("passkeys.description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {model.error ? (
          <Alert variant="destructive">
            <AlertTitle>{t("passkeys.errorTitle")}</AlertTitle>
            <AlertDescription>{model.error}</AlertDescription>
            <Button variant="outline" disabled={model.refreshing} onClick={model.retry}>
              {common("retry")}
            </Button>
          </Alert>
        ) : null}
        <form.AppForm>
          <Form form={form} className="flex flex-col gap-3">
            <form.AppField name="name">
              {(field) => (
                <field.TextField
                  label={t("passkeys.namePlaceholder")}
                  placeholder={t("passkeys.namePlaceholder")}
                  maxLength={64}
                />
              )}
            </form.AppField>
            <form.SubmitButton
              className="w-auto self-start"
              pendingLabel={t("passkeys.registering")}
            >
              {t("passkeys.register")}
            </form.SubmitButton>
          </Form>
        </form.AppForm>
        {model.loading ? (
          <div role="status" aria-label={common("loading")} aria-busy={true}>
            <Skeleton className="h-24 w-full" />
          </div>
        ) : model.passkeys.length ? (
          <div className="divide-y rounded-lg border">{children}</div>
        ) : model.readSucceeded ? (
          <p className="text-sm text-muted-foreground">{t("passkeys.empty")}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}
