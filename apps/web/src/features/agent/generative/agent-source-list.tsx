"use client";
import type * as React from "react";
import type { AgentEvidenceDocument } from "@repo/contracts";
import { AgentSources } from "../components/agent-sources";

/**
 * The retrieved passages and cited links behind one answer.
 *
 * This block wraps the existing source panel rather than re-rendering it: the
 * panel already owns the exact-passage, authority and citation-state rules.
 */
export function AgentSourceList({
  props,
}: {
  props: {
    documents: readonly AgentEvidenceDocument[];
    links: readonly { label: string; url: string; host: string }[];
    graphBuildId: string | null;
    thesaurusEdition: string | null;
  };
}): React.JSX.Element {
  const sources = props.links.map((link) => ({
    key: link.url,
    label: link.label,
    url: link.url,
    host: link.host,
  }));
  return (
    <AgentSources
      documents={props.documents}
      conflicts={[]}
      sources={sources}
      graphBuildId={props.graphBuildId}
      thesaurusEdition={props.thesaurusEdition}
    />
  );
}
