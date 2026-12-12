"use client";
import * as React from "react";
import { History, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSurfaceLocale } from "@/lib/translations";
import type { DocumentVersionsController } from "../use-document-versions";
import { shortHash } from "../document-versions";
import { viewerCopy } from "../viewer-copy";
import { VersionCompare } from "./agent-version-compare";
import { VersionEntry } from "./agent-version-entry";

/**
 * The archived versions of the open source document.
 *
 * A pure view over the versions controller: the request, its cancellation and
 * its retry live in `useDocumentVersions`. Dates and hashes are shown for every
 * version, and the before/after text diff is computed only when the reader opens
 * it. The live document is the "after" side, so the diff answers what changed
 * between this snapshot and what the corpus serves now.
 */
export function AgentVersionsPanel({
  controller,
}: {
  controller: DocumentVersionsController;
}): React.JSX.Element | null {
  const locale = useSurfaceLocale();
  const copy = viewerCopy(locale);
  const [expanded, setExpanded] = React.useState(false);
  const panelId = React.useId();
  const versions = controller.versions;

  if (controller.state === "idle") return null;

  return (
    <section className="shrink-0 border-t border-border/70" aria-label={copy.versions}>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={expanded ? panelId : undefined}
        onClick={() => setExpanded((value) => !value)}
        className="flex w-full items-center gap-2 px-5 py-3 text-start text-xs font-medium text-foreground hover:bg-secondary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <History className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        {copy.versions}
        {versions ? ` · ${versions.total}` : null}
      </button>
      {expanded ? (
        <div id={panelId} className="max-h-72 overflow-y-auto px-5 pb-4">
          {controller.state === "loading" ? (
            <p className="text-xs text-muted-foreground" role="status" aria-live="polite">
              {copy.versionsLoading}
            </p>
          ) : controller.state === "error" ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-xs text-destructive">{copy.versionsError}</p>
              <Button type="button" size="sm" variant="outline" onClick={controller.retry}>
                <RotateCw aria-hidden />
                {copy.versionsRetry}
              </Button>
            </div>
          ) : versions ? (
            <>
              <p className="mb-2 flex flex-wrap gap-x-2 text-[0.6875rem] text-muted-foreground">
                <span className="font-medium text-foreground">{copy.versionsCurrent}</span>
                <span title={versions.current.contentSha256}>
                  {copy.versionsHash}: {shortHash(versions.current.contentSha256)}
                </span>
              </p>
              {versions.versions.length === 0 ? (
                <p className="text-xs text-muted-foreground">{copy.versionsEmpty}</p>
              ) : (
                <>
                  <VersionCompare versions={versions} copy={copy} />
                  <ul className="space-y-2">
                    {versions.versions.map((version) => (
                      <VersionEntry
                        key={version.versionId}
                        version={version}
                        current={versions.current}
                        copy={copy}
                      />
                    ))}
                  </ul>
                </>
              )}
              {versions.truncated ? (
                <p className="mt-2 text-[0.6875rem] text-muted-foreground">
                  {copy.versionsTruncated}
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
