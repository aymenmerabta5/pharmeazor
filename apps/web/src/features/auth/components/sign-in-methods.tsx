"use client";
import type * as React from "react";
import { AuthOAuthButtons } from "./oauth-buttons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useSurfaceTranslations } from "@/lib/translations";
import type { AuthMethodsState } from "../types";

export function SignInMethods({
  state,
  disabled = false,
}: {
  state: AuthMethodsState;
  disabled?: boolean;
}): React.JSX.Element {
  const t = useSurfaceTranslations("auth");
  return (
    <div className="flex flex-col gap-4">
      {state.error ? (
        <Alert variant="destructive">
          <AlertTitle>{t("signIn.errorTitle")}</AlertTitle>
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      ) : null}
      <AuthOAuthButtons
        googleLabel={t("signIn.oauthGoogle")}
        appleLabel={t("signIn.oauthApple")}
        githubLabel={t("signIn.oauthGitHub")}
        separatorLabel={t("signIn.or")}
        onSelect={state.onOAuth}
        disabled={disabled || state.pending}
      />
      <Button
        type="button"
        variant="outline"
        className="h-11 w-full rounded-xl bg-card font-medium"
        disabled={disabled || state.pending}
        onClick={() => void state.onPasskey()}
      >
        {state.passkeyPending ? t("signIn.passkeyPending") : t("signIn.passkey")}
      </Button>
    </div>
  );
}
