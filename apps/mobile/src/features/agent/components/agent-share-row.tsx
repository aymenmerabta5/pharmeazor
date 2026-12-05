import * as React from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";
import type { AgentShareSummary } from "../model";

/** One shared link, with an inline confirmation before it is revoked. */
export function AgentShareRow({
  entry,
  date,
  deleting,
  disabled,
  onCopy,
  onDelete,
  t,
}: {
  entry: AgentShareSummary;
  date: string;
  deleting: boolean;
  disabled: boolean;
  onCopy(): void;
  onDelete(): void;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element {
  const [confirming, setConfirming] = React.useState(false);
  return (
    <View className="gap-2 border-b border-border py-3">
      <Text className="text-sm font-medium" numberOfLines={2}>
        {entry.title || t("sharedLinkConversation")}
      </Text>
      <Text className="text-xs text-muted-foreground">
        {t("sharedLinkDate")}: {date}
      </Text>
      <View className="flex-row flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          accessibilityLabel={t("sharedLinkCopy")}
          onPress={onCopy}
        >
          <Text>{t("sharedLinkCopy")}</Text>
        </Button>
        {confirming ? (
          <>
            <Button
              variant="destructive"
              size="sm"
              isLoading={deleting}
              accessibilityLabel={t("sharedLinkDeleteTitle")}
              onPress={() => {
                setConfirming(false);
                onDelete();
              }}
            >
              <Text>{t("sharedLinkDelete")}</Text>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              accessibilityLabel={t("sharedLinksCancel")}
              onPress={() => setConfirming(false)}
            >
              <Text>{t("sharedLinksCancel")}</Text>
            </Button>
          </>
        ) : (
          <Button
            variant="destructive"
            size="sm"
            disabled={disabled}
            accessibilityLabel={t("sharedLinkDelete")}
            onPress={() => setConfirming(true)}
          >
            <Text>{t("sharedLinkDelete")}</Text>
          </Button>
        )}
      </View>
    </View>
  );
}
