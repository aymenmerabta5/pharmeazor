import type * as React from "react";
import { useSurfaceTranslations } from "@/lib/translations";
import { useEmailFlowForm } from "./use-email-flow-form";
import { EmailFlowForm } from "./components/email-flow-form";
export function VerifyEmailScreen(): React.JSX.Element {
  const t = useSurfaceTranslations("auth");
  const state = useEmailFlowForm("verify-email");
  return (
    <EmailFlowForm
      state={state}
      title={t("emailFlow.verifyEmail.title")}
      description={t("emailFlow.verifyEmail.description")}
    />
  );
}
