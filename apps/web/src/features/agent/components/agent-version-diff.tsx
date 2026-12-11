"use client";
import * as React from "react";
import type { DocumentDiff } from "../document-versions";
import type { ViewerCopy } from "../viewer-copy";

/**
 * The bounded before/after text of one archived version.
 *
 * A diff with no added or removed line and an untruncated live document says so
 * instead of drawing an empty box. Truncation by the differ or by the live
 * document, and a coarse fallback diff, keep their notices visible.
 */
export function VersionDiffView({
  diff,
  copy,
  currentTruncated,
}: {
  diff: DocumentDiff;
  copy: ViewerCopy;
  currentTruncated: boolean;
}): React.JSX.Element {
  if (diff.added === 0 && diff.removed === 0 && !currentTruncated) {
    return <p className="mt-2 text-xs text-muted-foreground">{copy.versionsNoChanges}</p>;
  }
  return (
    <div className="mt-2">
      <pre
        className="max-h-48 overflow-auto rounded-md border border-border/70 bg-secondary/30 p-2 text-[0.6875rem] leading-4"
        dir="auto"
      >
        {diff.lines.map((line, index) => (
          <div
            key={`${line.kind}-${index}`}
            className={
              line.kind === "removed"
                ? "bg-destructive/5 text-destructive"
                : line.kind === "added"
                  ? "bg-primary/5 text-foreground"
                  : "text-muted-foreground"
            }
          >
            {line.kind === "removed" ? "- " : line.kind === "added" ? "+ " : "  "}
            {line.text || " "}
          </div>
        ))}
      </pre>
      {diff.truncated || currentTruncated ? (
        <p className="mt-1 text-[0.6875rem] text-muted-foreground">{copy.versionsDiffTruncated}</p>
      ) : null}
      {diff.coarse ? (
        <p className="mt-1 text-[0.6875rem] text-muted-foreground">{copy.versionsCoarse}</p>
      ) : null}
    </div>
  );
}
