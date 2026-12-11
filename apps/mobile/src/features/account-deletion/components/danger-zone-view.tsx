"use client";
import type * as React from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Text } from "@/components/ui/text";
import { NativeFormField } from "@/components/form-fields/native-field";
import { useSurfaceTranslations } from "@/lib/translations";

import type { AccountDeletion } from "../use-account-deletion";
export function DangerZoneView({ model }: { model: AccountDeletion }): React.JSX.Element {
  const t = useSurfaceTranslations("settings");
  const { form, open, onOpenChange, cancel, error, pending } = model;
  return (
    <Card className="border-destructive/20">
      <CardHeader>
        <CardTitle className="text-destructive">{t("danger.title")}</CardTitle>
        <CardDescription>{t("danger.description")}</CardDescription>
      </CardHeader>
      <CardContent className="gap-3">
        <Button variant="destructive" onPress={() => onOpenChange(true)}>
          <Text>{t("danger.delete")}</Text>
        </Button>
        <Dialog open={open} onOpenChange={onOpenChange}>
          <DialogContent accessibilityLabel={t("danger.dialogTitle")} className="gap-4">
            <DialogHeader>
              <DialogTitle>{t("danger.dialogTitle")}</DialogTitle>
              <DialogDescription>{t("danger.dialogDescription")}</DialogDescription>
            </DialogHeader>
            {error ? (
              <Alert accessibilityRole="alert" variant="destructive">
                <AlertTitle>{t("danger.errorTitle")}</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
            <form.Field name="password">
              {(field) => (
                <NativeFormField
                  label={t("danger.passwordLabel")}
                  description={t("danger.passwordDescription")}
                  placeholder={t("danger.passwordPlaceholder")}
                  value={field.state.value}
                  onChange={field.handleChange}
                  onBlur={field.handleBlur}
                  errors={field.state.meta.errors}
                  secureTextEntry
                  autoCapitalize="none"
                  disabled={pending}
                />
              )}
            </form.Field>
            <form.Subscribe selector={(state) => [state.canSubmit, state.isSubmitting] as const}>
              {([canSubmit, submitting]) => (
                <DialogFooter>
                  <Button
                    variant="destructive"
                    isLoading={pending || submitting}
                    disabled={pending || submitting || !canSubmit}
                    onPress={() => void form.handleSubmit()}
                  >
                    <Text>
                      {pending || submitting ? t("danger.deleting") : t("danger.confirm")}
                    </Text>
                  </Button>
                  <Button variant="outline" disabled={pending} onPress={cancel}>
                    <Text>{t("danger.cancel")}</Text>
                  </Button>
                </DialogFooter>
              )}
            </form.Subscribe>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}
