"use client";
import * as React from "react";
import { formatRetrievalDate } from "@repo/contracts";
import { compareDocumentSides, shortHash, type DocumentVersionsView } from "../document-versions";
import type { ViewerCopy } from "../viewer-copy";

interface SnapshotChoice {
  readonly id: string;
  readonly label: string;
  readonly contentMarkdown: string;
  readonly truncated: boolean;
  readonly date: string | null;
  readonly contentSha256: string;
}

function countLabel(template: string, count: number): string {
  return template.replace("{count}", String(count));
}

/**
 * Two archived snapshots read side by side.
 *
 * The archives carry no validity interval, so there is no as-of
 * reconstruction to offer: the panel shows the stored Markdown of each
 * selected snapshot and the measured line diff between them. The live
 * document is one more choice, which is why the right side defaults to it.
 */
export function VersionCompare({
  versions,
  copy,
}: {
  versions: DocumentVersionsView;
  copy: ViewerCopy;
}): React.JSX.Element | null {
  const choices = React.useMemo<SnapshotChoice[]>(
    () => [
      ...versions.versions.map((version) => ({
        id: version.versionId,
        label: formatRetrievalDate(version.supersededAt ?? version.publicationDate),
        contentMarkdown: version.contentMarkdown,
        truncated: version.truncated,
        date: version.publicationDate,
        contentSha256: version.contentSha256,
      })),
      {
        id: "current",
        label: copy.versionsCurrent,
        contentMarkdown: versions.current.contentMarkdown,
        truncated: versions.current.truncated,
        date: versions.current.publicationDate,
        contentSha256: versions.current.contentSha256,
      },
    ],
    [versions, copy.versionsCurrent],
  );

  // Oldest archived snapshot against the live document: the widest real
  // change a reader can see without choosing anything.
  const firstChoice = choices.length > 1 ? choices[choices.length - 2]! : choices[0]!;
  const [leftId, setLeftId] = React.useState(firstChoice.id);
  const [rightId, setRightId] = React.useState("current");
  const left = choices.find((choice) => choice.id === leftId) ?? firstChoice;
  const right = choices.find((choice) => choice.id === rightId) ?? choices[choices.length - 1]!;
  const comparison = React.useMemo(
    () => compareDocumentSides(left.contentMarkdown, right.contentMarkdown),
    [left.contentMarkdown, right.contentMarkdown],
  );

  if (choices.length < 2) return null;

  return (
    <section
      className="mb-3 rounded-lg border border-border/70 p-3"
      aria-label={copy.versionsCompare}
    >
      <p className="text-xs font-medium text-foreground">{copy.versionsCompare}</p>
      <p className="mt-1 text-[0.6875rem] leading-4 text-muted-foreground">
        {copy.versionsCompareHint}
      </p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-[0.6875rem] text-muted-foreground">
          {copy.versionsCompareFrom}
          <select
            value={leftId}
            onChange={(event) => setLeftId(event.target.value)}
            className="min-h-9 rounded-md border border-border/70 bg-card px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            {choices.map((choice) => (
              <option key={choice.id} value={choice.id}>
                {choice.label} · {shortHash(choice.contentSha256)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[0.6875rem] text-muted-foreground">
          {copy.versionsCompareTo}
          <select
            value={rightId}
            onChange={(event) => setRightId(event.target.value)}
            className="min-h-9 rounded-md border border-border/70 bg-card px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            {choices.map((choice) => (
              <option key={choice.id} value={choice.id}>
                {choice.label} · {shortHash(choice.contentSha256)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="mt-2 flex flex-wrap gap-x-3 text-[0.6875rem] text-muted-foreground">
        <span>{countLabel(copy.versionsAdded, comparison.added)}</span>
        <span>{countLabel(copy.versionsRemoved, comparison.removed)}</span>
      </p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        {[
          { key: "left", side: left, lines: comparison.leftLines },
          { key: "right", side: right, lines: comparison.rightLines },
        ].map(({ key, side, lines }) => (
          <div key={key} className="min-w-0 rounded-md border border-border/60 bg-secondary/20">
            <p className="flex flex-wrap items-baseline gap-x-2 border-b border-border/60 px-2 py-1.5 text-[0.6875rem] text-muted-foreground">
              <span className="font-medium text-foreground">{formatRetrievalDate(side.date)}</span>
              <span title={side.contentSha256}>{shortHash(side.contentSha256)}</span>
            </p>
            <pre
              dir="auto"
              className="max-h-48 overflow-auto p-2 text-[0.6875rem] leading-4 text-foreground/85"
            >
              {lines.join("\n") || " "}
            </pre>
          </div>
        ))}
      </div>
      {comparison.truncated ? (
        <p className="mt-1 text-[0.6875rem] text-muted-foreground">
          {copy.versionsCompareTruncated}
        </p>
      ) : null}
      {left.truncated || right.truncated ? (
        <p className="mt-1 text-[0.6875rem] text-muted-foreground">{copy.versionsDiffTruncated}</p>
      ) : null}
      {comparison.coarse ? (
        <p className="mt-1 text-[0.6875rem] text-muted-foreground">{copy.versionsCoarse}</p>
      ) : null}
    </section>
  );
}
