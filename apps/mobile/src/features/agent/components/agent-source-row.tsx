import * as React from "react";
import { Linking, Pressable, View } from "react-native";
import { formatRetrievalDate, type AgentEvidenceDocument } from "@repo/contracts";
import { Badge } from "@/components/ui/badge";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";

function authorityVariant(level: number): "default" | "secondary" | "outline" | "destructive" {
  if (level === 1) return "default";
  if (level === 2) return "outline";
  if (level === 3) return "secondary";
  return "outline";
}

function openSource(url: string): void {
  // Only a web link is opened; any other scheme stays inert data.
  if (!/^https?:\/\//i.test(url)) return;
  void Linking.openURL(url).catch(() => undefined);
}

/**
 * One retrieved passage on mobile.
 *
 * The text is the chunk's exact content, never a model paraphrase, and the
 * citation state is computed from the finished answer. A passage the answer
 * did not cite stays visible and marked, so the panel shows what was available
 * as well as what was used.
 */
export function AgentSourceRow({
  document,
  index,
  t,
}: {
  document: AgentEvidenceDocument;
  index: number;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element {
  const [expanded, setExpanded] = React.useState(false);
  const url = document.sourceUrl;
  return (
    <View className="rounded-2xl border border-border bg-card px-3 py-3">
      <View className="flex-row flex-wrap items-center gap-2">
        <View className="size-6 items-center justify-center rounded-full bg-secondary">
          <Text className="text-[11px] font-semibold text-secondary-foreground">{index + 1}</Text>
        </View>
        <Text numberOfLines={1} className="min-w-0 flex-1 text-sm font-medium text-foreground">
          {document.sourceName}
        </Text>
        <Badge variant={authorityVariant(document.authorityLevel)}>
          {t("sourceAuthority", {
            level: document.authorityLevel,
            label: document.authorityLabel,
          })}
        </Badge>
        <Badge variant={document.cited ? "default" : "outline"}>
          {document.cited ? t("sourceCited") : t("sourceUncited")}
        </Badge>
      </View>
      {document.title || document.sectionHeading ? (
        <Text
          numberOfLines={1}
          style={{ writingDirection: "auto" }}
          className="mt-1.5 text-xs text-muted-foreground"
        >
          {[document.title, document.sectionHeading].filter(Boolean).join(" · ")}
        </Text>
      ) : null}
      <Text className="mt-1 text-[11px] leading-4 text-muted-foreground">
        {t("sourcePublished", { date: formatRetrievalDate(document.publicationDate) })}
        {" · "}
        {t("sourceCollected", { date: formatRetrievalDate(document.collectedAt) })}
      </Text>
      <Text
        style={{ writingDirection: "auto" }}
        className={
          document.cited
            ? "mt-2 text-xs leading-5 text-foreground/85"
            : "mt-2 text-xs leading-5 text-muted-foreground"
        }
      >
        {document.excerpt}
      </Text>
      {document.excerptTruncated ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            onPress={() => setExpanded((value) => !value)}
            className="mt-1 min-h-9 justify-center self-start active:opacity-70"
          >
            <Text className="text-[11px] font-medium text-primary">{t("sourcePassage")}</Text>
          </Pressable>
          {expanded ? (
            <Text className="mt-1 text-xs leading-5 text-foreground/85">{document.content}</Text>
          ) : null}
        </>
      ) : null}
      {url ? (
        <Pressable
          accessibilityRole="link"
          onPress={() => openSource(url)}
          className="mt-1 min-h-9 justify-center self-start active:opacity-70"
        >
          <Text className="text-[11px] font-medium text-primary">{t("openSource")}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
