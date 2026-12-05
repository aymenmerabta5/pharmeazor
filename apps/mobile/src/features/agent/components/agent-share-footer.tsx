import * as React from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";
import type { AgentShare } from "../use-agent-share";

/** The dialog actions, with the irreversible "delete all" step confirmed. */
export function AgentShareFooter({
  share,
  t,
}: {
  share: AgentShare;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element {
  const [confirmingAll, setConfirmingAll] = React.useState(false);

  React.useEffect(() => {
    if (!share.open) setConfirmingAll(false);
  }, [share.open]);

  return (
    <View className="mt-4 flex-row flex-wrap items-center justify-end gap-2">
      {share.shares.length > 0 ? (
        confirmingAll ? (
          <>
            <Button
              variant="destructive"
              size="sm"
              isLoading={share.deletingAll}
              accessibilityLabel={t("sharedLinkDeleteAllTitle")}
              onPress={() => {
                setConfirmingAll(false);
                void share.deleteAll();
              }}
            >
              <Text>{t("sharedLinkDeleteAll")}</Text>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              accessibilityLabel={t("sharedLinksCancel")}
              onPress={() => setConfirmingAll(false)}
            >
              <Text>{t("sharedLinksCancel")}</Text>
            </Button>
          </>
        ) : (
          <Button
            variant="destructive"
            size="sm"
            disabled={share.deletingAll || share.deletingId !== null}
            accessibilityLabel={t("sharedLinkDeleteAll")}
            onPress={() => setConfirmingAll(true)}
          >
            <Text>{t("sharedLinkDeleteAll")}</Text>
          </Button>
        )
      ) : null}
      <Button
        variant="ghost"
        size="sm"
        accessibilityLabel={t("sharedLinksClose")}
        onPress={share.closeManager}
      >
        <Text>{t("sharedLinksClose")}</Text>
      </Button>
    </View>
  );
}
