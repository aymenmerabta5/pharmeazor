import type * as React from "react";
import type { AgentAnswerLink, AgentEvidenceDocument } from "@repo/contracts";
import { useTranslations } from "@/lib/i18n";
import { AgentSources } from "../components/agent-sources";

/**
 * The retrieved passages and cited links behind one answer.
 *
 * This block wraps the existing source panel rather than re-rendering it: the
 * panel already owns the exact-passage, authority and citation-state rules.
 * Conflicts are a sibling block, so they are not passed here.
 */
export function AgentSourceList({
  props,
}: {
  props: {
    documents: readonly AgentEvidenceDocument[];
    links: readonly AgentAnswerLink[];
    graphBuildId: string | null;
    thesaurusEdition: string | null;
  };
}): React.JSX.Element {
  const t = useTranslations("agent");
  return (
    <AgentSources
      documents={props.documents}
      conflicts={[]}
      sources={props.links}
      graphBuildId={props.graphBuildId}
      thesaurusEdition={props.thesaurusEdition}
      t={t}
    />
  );
}
