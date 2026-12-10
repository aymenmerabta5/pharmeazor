import type * as React from "react";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";

/** The published graph and Thesaurus editions behind one answer. */
export function AgentSourceProvenance({
  graphBuildId,
  thesaurusEdition,
  t,
}: {
  graphBuildId: string | null;
  thesaurusEdition: string | null;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element | null {
  if (!graphBuildId && !thesaurusEdition) return null;
  return (
    <Text numberOfLines={2} className="mt-1 text-[11px] leading-5 text-muted-foreground">
      {graphBuildId ? t("sourceGraphBuild", { id: `${graphBuildId.slice(0, 12)}…` }) : ""}
      {graphBuildId && thesaurusEdition ? " · " : ""}
      {thesaurusEdition ? t("sourceThesaurus", { edition: thesaurusEdition }) : ""}
    </Text>
  );
}
