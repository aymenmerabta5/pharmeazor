import * as React from "react";
import { Pressable, View } from "react-native";
import { formatRetrievalDate } from "@repo/contracts";
import { Text } from "@/components/ui/text";
import {
  diffDocumentLines,
  shortHash,
  type DocumentVersionEntry,
  type DocumentVersionsView,
} from "../document-viewer";
import type { ViewerCopy } from "../viewer-copy";
import { VersionDiffView } from "./agent-version-diff";

/**
 * One archived version on mobile: its dates, hashes and on-demand diff.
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
  return (
    <View className="rounded-xl border border-border/70 p-3">
      <Text className="text-xs font-medium text-foreground">
        {copy.versionsSuperseded} · {formatRetrievalDate(version.supersededAt)}
      </Text>
      <Text className="mt-1 text-[11px] leading-4 text-muted-foreground">
        {copy.versionsPublished} {formatRetrievalDate(version.publicationDate)}
      </Text>
      <Text
        accessibilityLabel={`${copy.versionsHash}: ${version.contentSha256}${
          version.supersededBySha256 ? ` → ${version.supersededBySha256}` : ""
        }${version.truncated ? ` · ${copy.versionsDiffTruncated}` : ""}`}
        className="mt-1 text-[11px] leading-4 text-muted-foreground"
      >
        {copy.versionsHash}: {shortHash(version.contentSha256)}
        {version.supersededBySha256 ? ` → ${shortHash(version.supersededBySha256)}` : ""}
        {version.truncated ? ` · ${copy.versionsDiffTruncated}` : ""}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        className="mt-2 min-h-11 justify-center self-start active:opacity-70"
      >
        <Text className="text-[11px] font-medium text-primary">{copy.versionsDiff}</Text>
      </Pressable>
      {open && diff ? (
        <VersionDiffView diff={diff} copy={copy} currentTruncated={current.truncated} />
      ) : null}
    </View>
  );
}
