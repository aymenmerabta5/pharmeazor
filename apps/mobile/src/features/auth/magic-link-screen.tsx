import type * as React from "react";
import { useSurfaceTranslations } from "@/lib/translations";
import { useEmailFlowForm } from "./use-email-flow-form";
import { EmailFlowForm } from "./components/email-flow-form";
export function MagicLinkScreen(): React.JSX.Element {
  const t = useSurfaceTranslations("auth");
  const state = useEmailFlowForm("magic-link");
  return (
    <EmailFlowForm
      state={state}
      title={t("emailFlow.magicLink.title")}
      description={t("emailFlow.magicLink.description")}
    />
  );
}
