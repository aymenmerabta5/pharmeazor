import * as React from "react";
import { Pressable, ScrollView, View } from "react-native";
import { Text } from "@/components/ui/text";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import { shortHash } from "../document-viewer";
import type { DocumentVersionsState } from "../use-source-document";
import { viewerCopy } from "../viewer-copy";
import { VersionCompare } from "./agent-version-compare";
import { VersionEntry } from "./agent-version-entry";

/**
 * The archived versions of the open source document, on mobile.
 *
 * A pure view over the versions controller: the read, its cancellation and its
 * retry live in `useSourceDocument`. The live document is the "after" side of
 * the diff, and the diff is computed only when a version is opened.
 */
export function AgentVersionsPanel({
  versions,
}: {
  versions: DocumentVersionsState;
}): React.JSX.Element | null {
  const { locale } = usePlatformI18n();
  const common = useTranslations("common");
  const copy = viewerCopy(locale);
  const [expanded, setExpanded] = React.useState(false);
  const history = versions.versions;

  if (versions.state === "idle") return null;

  return (
    <View className="border-t border-border/70">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)}
        className="min-h-11 flex-row items-center gap-2 px-4 py-2 active:opacity-70"
      >
        <Text className="text-xs font-medium text-foreground">
          {copy.versions}
          {history ? ` · ${history.total}` : ""}
        </Text>
      </Pressable>
      {expanded ? (
        <ScrollView className="max-h-72 px-4 pb-3">
          {versions.state === "loading" ? (
            <Text className="text-xs text-muted-foreground">{copy.versionsLoading}</Text>
          ) : versions.state === "error" ? (
            <View className="flex-row flex-wrap items-center gap-3">
              <Text className="text-xs text-destructive">{copy.versionsError}</Text>
              <Pressable
                accessibilityRole="button"
                onPress={versions.retry}
                className="min-h-11 justify-center active:opacity-70"
              >
                <Text className="text-xs font-medium text-primary">{common("retry")}</Text>
              </Pressable>
            </View>
          ) : history ? (
            <>
              <Text
                accessibilityLabel={`${copy.versionsCurrent} · ${copy.versionsHash}: ${history.current.contentSha256}`}
                className="mb-2 text-[11px] leading-4 text-muted-foreground"
              >
                {copy.versionsCurrent} · {copy.versionsHash}:{" "}
                {shortHash(history.current.contentSha256)}
              </Text>
              {history.versions.length === 0 ? (
                <Text className="text-xs text-muted-foreground">{copy.versionsEmpty}</Text>
              ) : (
                <>
                  <VersionCompare versions={history} copy={copy} />
                  <View className="gap-2">
                    {history.versions.map((version) => (
                      <VersionEntry
                        key={version.versionId}
                        version={version}
                        current={history.current}
                        copy={copy}
                      />
                    ))}
                  </View>
                </>
              )}
              {history.truncated ? (
                <Text className="mt-2 text-[11px] text-muted-foreground">
                  {copy.versionsTruncated}
                </Text>
              ) : null}
            </>
          ) : null}
        </ScrollView>
      ) : null}
    </View>
  );
}
