import type * as React from "react";
import { Pressable, ScrollView, View } from "react-native";
import { Text } from "@/components/ui/text";
import { Markdown } from "@/components/ui/markdown";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { NamespaceTranslate } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { AgentShare } from "../use-agent-share";

/**
 * The share controls above the conversation.
 *
 * Sharing and link management stay on the surface the person is already on,
 * matching the web header instead of hiding them behind a menu. Creating the
 * public link is confirmed against a preview, because one tap would otherwise
 * publish the whole transcript.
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
          onPress={share.requestShare}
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
          className="mt-1 min-h-11 justify-center self-start"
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
      <Dialog
        open={share.preview !== null}
        onOpenChange={(open) => {
          if (!open) share.cancelShare();
        }}
      >
        <DialogContent accessibilityLabel={t("share")}>
          <DialogHeader>
            <DialogTitle>{t("share")}</DialogTitle>
            <DialogDescription>{t("sharedLinksDescription")}</DialogDescription>
          </DialogHeader>
          <ScrollView className="my-4 max-h-64" contentContainerClassName="gap-2">
            {(share.preview ?? []).map((entry, index) => (
              <View
                key={index}
                className={cn(
                  "max-w-[92%] rounded-xl px-3 py-2",
                  entry.role === "user"
                    ? "self-end bg-muted"
                    : "self-start border border-border/80 bg-card",
                )}
              >
                <Markdown text={entry.text} className="text-sm leading-5" />
              </View>
            ))}
          </ScrollView>
          <View className="flex-row justify-end gap-2">
            <Button variant="ghost" size="sm" onPress={share.cancelShare}>
              <Text>{t("sharedLinksCancel")}</Text>
            </Button>
            <Button size="sm" isLoading={share.sharing} onPress={() => void share.share()}>
              <Text>{share.sharing ? t("sharing") : t("share")}</Text>
            </Button>
          </View>
        </DialogContent>
      </Dialog>
    </View>
  );
}
