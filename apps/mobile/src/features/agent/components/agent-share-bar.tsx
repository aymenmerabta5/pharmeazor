import type * as React from "react";
import { Pressable, View } from "react-native";
import { Text } from "@/components/ui/text";
import { Button } from "@/components/ui/button";
import type { NamespaceTranslate } from "@/lib/i18n";
import type { AgentShare } from "../use-agent-share";

/**
 * The share controls above the conversation.
 *
 * Sharing and link management stay on the surface the person is already on,
 * matching the web header instead of hiding them behind a menu.
 */
export function AgentShareBar({
  share,
  t,
}: {
  share: AgentShare;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element {
  return (
    <View className="border-b border-border bg-background px-4 py-2">
      <View className="flex-row items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={!share.canShare}
          isLoading={share.sharing}
          accessibilityLabel={t("share")}
          onPress={() => void share.share()}
        >
          <Text>{share.sharing ? t("sharing") : t("share")}</Text>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          accessibilityLabel={t("manageLinks")}
          onPress={share.openManager}
        >
          <Text>{t("manageLinks")}</Text>
        </Button>
      </View>
      {share.notice ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={share.notice.message}
          onPress={share.dismissNotice}
          className="mt-1"
        >
          <Text
            className={
              share.notice.kind === "error"
                ? "text-xs text-destructive"
                : "text-xs text-muted-foreground"
            }
          >
            {share.notice.message}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}
