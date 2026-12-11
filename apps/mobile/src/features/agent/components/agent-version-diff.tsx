import * as React from "react";
import { Text, View } from "react-native";
import type { DocumentDiff } from "../document-viewer";
import type { ViewerCopy } from "../viewer-copy";

/**
 * The bounded before/after text of one archived version, on mobile.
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
    return <Text className="mt-2 text-xs text-muted-foreground">{copy.versionsNoChanges}</Text>;
  }
  return (
    <View className="mt-2">
      <View className="max-h-48 overflow-hidden rounded-md border border-border/70 bg-secondary/30 p-2">
        {diff.lines.map((line, index) => (
          <Text
            key={`${line.kind}-${index}`}
            style={{ writingDirection: "auto" }}
            className={
              line.kind === "removed"
                ? "text-[11px] leading-4 text-destructive"
                : line.kind === "added"
                  ? "text-[11px] leading-4 text-foreground"
                  : "text-[11px] leading-4 text-muted-foreground"
            }
          >
            {line.kind === "removed" ? "- " : line.kind === "added" ? "+ " : "  "}
            {line.text || " "}
          </Text>
        ))}
      </View>
      {diff.truncated || currentTruncated ? (
        <Text className="mt-1 text-[11px] text-muted-foreground">{copy.versionsDiffTruncated}</Text>
      ) : null}
      {diff.coarse ? (
        <Text className="mt-1 text-[11px] text-muted-foreground">{copy.versionsCoarse}</Text>
      ) : null}
    </View>
  );
}
