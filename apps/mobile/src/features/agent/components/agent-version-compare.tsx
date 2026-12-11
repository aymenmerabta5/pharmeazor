import * as React from "react";
import { Pressable, View } from "react-native";
import { formatRetrievalDate } from "@repo/contracts";
import { Text } from "@/components/ui/text";
import { compareDocumentSides, shortHash, type DocumentVersionsView } from "../document-viewer";
import type { ViewerCopy } from "../viewer-copy";

/** Mobile keeps each column short; the notice says the text was cut. */
const COMPARE_LINES = 40;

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
 * Two archived snapshots read side by side, on mobile.
 *
 * The archives carry no validity interval, so there is no as-of
 * reconstruction to offer: the panel shows the stored Markdown of each
 * selected snapshot and the measured line diff between them. The selectors
 * cycle through the available snapshots because a native picker would add a
 * dependency for two short lists.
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

  const firstChoice = choices.length > 1 ? choices[choices.length - 2]! : choices[0]!;
  const [leftId, setLeftId] = React.useState(firstChoice.id);
  const [rightId, setRightId] = React.useState("current");
  const left = choices.find((choice) => choice.id === leftId) ?? firstChoice;
  const right = choices.find((choice) => choice.id === rightId) ?? choices[choices.length - 1]!;
  const comparison = React.useMemo(
    () =>
      compareDocumentSides(left.contentMarkdown, right.contentMarkdown, {
        maxLines: COMPARE_LINES,
      }),
    [left.contentMarkdown, right.contentMarkdown],
  );

  if (choices.length < 2) return null;

  function cycle(id: string, select: (next: string) => void): void {
    const index = choices.findIndex((choice) => choice.id === id);
    const next = choices[(index + 1) % choices.length];
    if (next) select(next.id);
  }

  const sides = [
    { key: "left", label: copy.versionsCompareFrom, side: left, lines: comparison.leftLines },
    { key: "right", label: copy.versionsCompareTo, side: right, lines: comparison.rightLines },
  ];

  return (
    <View className="mb-3 rounded-xl border border-border/70 p-3">
      <Text className="text-xs font-medium text-foreground">{copy.versionsCompare}</Text>
      <Text className="mt-1 text-[11px] leading-4 text-muted-foreground">
        {copy.versionsCompareHint}
      </Text>
      <View className="mt-2 gap-2">
        {sides.map(({ key, label, side }) => (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityLabel={`${label}: ${side.label}`}
            accessibilityHint={copy.versionsCompareCycle}
            onPress={() =>
              key === "left" ? cycle(left.id, setLeftId) : cycle(right.id, setRightId)
            }
            className="min-h-9 justify-center rounded-md border border-border/70 bg-card px-2 py-1.5 active:opacity-70"
          >
            <Text className="text-[11px] leading-4 text-foreground">
              <Text className="text-muted-foreground">{label} · </Text>
              {side.label} · {shortHash(side.contentSha256)}
            </Text>
          </Pressable>
        ))}
      </View>
      <Text className="mt-2 text-[11px] text-muted-foreground">
        {countLabel(copy.versionsAdded, comparison.added)} ·{" "}
        {countLabel(copy.versionsRemoved, comparison.removed)}
      </Text>
      <View className="mt-2 gap-2">
        {sides.map(({ key, side, lines }) => (
          <View
            key={key}
            className="rounded-md border border-border/60 bg-secondary/20 px-2 py-1.5"
          >
            <Text className="text-[11px] leading-4 text-muted-foreground">
              {formatRetrievalDate(side.date)} · {shortHash(side.contentSha256)}
            </Text>
            <Text
              style={{ writingDirection: "auto" }}
              className="mt-1 text-[11px] leading-4 text-foreground/85"
            >
              {lines.join("\n") || " "}
            </Text>
          </View>
        ))}
      </View>
      {comparison.truncated ? (
        <Text className="mt-1 text-[11px] text-muted-foreground">
          {copy.versionsCompareTruncated}
        </Text>
      ) : null}
      {left.truncated || right.truncated ? (
        <Text className="mt-1 text-[11px] text-muted-foreground">{copy.versionsDiffTruncated}</Text>
      ) : null}
      {comparison.coarse ? (
        <Text className="mt-1 text-[11px] text-muted-foreground">{copy.versionsCoarse}</Text>
      ) : null}
    </View>
  );
}
