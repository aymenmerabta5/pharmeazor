"use client";
import * as React from "react";
import { formatRetrievalDate } from "@repo/contracts";
import {
  diffDocumentLines,
  shortHash,
  type DocumentVersionEntry,
  type DocumentVersionsView,
} from "../document-versions";
import type { ViewerCopy } from "../viewer-copy";
import { VersionDiffView } from "./agent-version-diff";

/**
 * One archived version: its dates, hashes and on-demand diff.
 *
 * The diff is computed only when the reader opens the row, so a long history
 * costs nothing until a comparison is asked for. The live document is the
 * "after" side, so the diff answers what changed between this snapshot and what
 * the corpus serves now.
 */
export function VersionEntry({
  version,
  current,
  copy,
}: {
  version: DocumentVersionEntry;
  current: DocumentVersionsView["current"];
  copy: ViewerCopy;
}): React.JSX.Element {
  const [open, setOpen] = React.useState(false);
  const diff = React.useMemo(
    () => (open ? diffDocumentLines(version.contentMarkdown, current.contentMarkdown) : null),
    [open, version.contentMarkdown, current.contentMarkdown],
  );
  const panelId = React.useId();
  return (
    <li className="rounded-lg border border-border/70 p-3">
      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs">
        <span className="font-medium text-foreground">
          {copy.versionsSuperseded} · {formatRetrievalDate(version.supersededAt)}
        </span>
        <span className="text-muted-foreground">
          {copy.versionsPublished} {formatRetrievalDate(version.publicationDate)}
        </span>
      </p>
      <p className="mt-1 flex flex-wrap gap-x-2 text-[0.6875rem] text-muted-foreground">
        <span title={version.contentSha256}>
          {copy.versionsHash}: {shortHash(version.contentSha256)}
        </span>
        {version.supersededBySha256 ? (
          <span title={version.supersededBySha256}>→ {shortHash(version.supersededBySha256)}</span>
        ) : null}
        {version.truncated ? <span>{copy.versionsDiffTruncated}</span> : null}
      </p>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((value) => !value)}
        className="mt-2 inline-flex items-center gap-1 text-[0.6875rem] font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        {copy.versionsDiff}
      </button>
      {open && diff ? (
        <div id={panelId}>
          <VersionDiffView diff={diff} copy={copy} currentTruncated={current.truncated} />
        </div>
      ) : null}
    </li>
  );
}
