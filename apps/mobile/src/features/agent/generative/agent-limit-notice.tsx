import type * as React from "react";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";

/** The standing reminder that the assistant did not assess this patient. */
export function AgentLimitNotice(): React.JSX.Element {
  const t = useTranslations("agent");
  return <Text className="text-xs leading-5 text-muted-foreground">{t("patientContextNote")}</Text>;
}
