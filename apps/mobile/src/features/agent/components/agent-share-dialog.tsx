import * as React from "react";
import { ActivityIndicator, ScrollView, View } from "react-native";
import { useResolveClassNames } from "uniwind";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";
import { useSurfaceLocale, useSurfaceTranslations } from "@/lib/translations";
import type { AgentShare } from "../use-agent-share";
import { AgentShareFooter } from "./agent-share-footer";
import { AgentShareRow } from "./agent-share-row";

/**
 * The owner's active links.
 *
 * Deletion is confirmed inline because revoking a link cannot be undone: the
 * token is the only handle a reader has, and the server never reissues it.
 */
export function AgentShareDialog({
  share,
  t,
}: {
  share: AgentShare;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element {
  const locale = useSurfaceLocale();
  const commonT = useSurfaceTranslations("common");
  const formatted = React.useMemo(
    () =>
      new Map(
        share.shares.map((entry) => [
          entry.id,
          new Date(entry.createdAt).toLocaleDateString(locale, {
            day: "numeric",
            month: "short",
            year: "numeric",
          }),
        ]),
      ),
    [locale, share.shares],
  );
  const indicatorColor = useResolveClassNames("text-muted-foreground").color;

  return (
    <Dialog
      open={share.open}
      onOpenChange={(open) => {
        if (!open) share.closeManager();
      }}
    >
      <DialogContent accessibilityLabel={t("sharedLinksTitle")} className="max-h-[85%]">
        <DialogHeader>
          <DialogTitle>{t("sharedLinksTitle")}</DialogTitle>
          <DialogDescription>{t("sharedLinksDescription")}</DialogDescription>
        </DialogHeader>
        {share.loading ? (
          <View className="items-center py-6">
            <ActivityIndicator color={indicatorColor} />
          </View>
        ) : share.error ? (
          <View className="gap-2 py-4">
            <Text accessibilityRole="alert" className="text-sm text-destructive">
              {share.error}
            </Text>
            <Button variant="outline" size="sm" onPress={() => void share.refresh()}>
              <Text>{commonT("retry")}</Text>
            </Button>
          </View>
        ) : share.shares.length === 0 ? (
          <View className="py-6">
            <Text className="text-sm font-medium">{t("sharedLinksEmpty")}</Text>
            <Text className="mt-1 text-xs text-muted-foreground">
              {t("sharedLinksEmptyDescription")}
            </Text>
          </View>
        ) : (
          <ScrollView className="max-h-80" contentContainerClassName="gap-1">
            {share.shares.map((entry) => (
              <AgentShareRow
                key={entry.id}
                entry={entry}
                date={formatted.get(entry.id) ?? entry.createdAt}
                deleting={share.deletingId === entry.id}
                disabled={share.deletingId !== null || share.deletingAll}
                onCopy={() => void share.copyShare(entry)}
                onDelete={() => void share.deleteShare(entry.id)}
                t={t}
              />
            ))}
          </ScrollView>
        )}
        <AgentShareFooter share={share} t={t} />
      </DialogContent>
    </Dialog>
  );
}
