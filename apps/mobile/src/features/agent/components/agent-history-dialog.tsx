import * as React from "react";
import { ActivityIndicator, Pressable, ScrollView, View } from "react-native";
import { Plus } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";
import type { AgentConversationSummary } from "../model";
import type { AgentConversationGroups } from "../model";

/**
 * Recent conversations, grouped today and earlier.
 *
 * Selecting an entry resumes that Eve session: the dialog closes and the
 * conversation hook swaps in the stored window and cursor for it. Starting a
 * new question from here resets to a fresh session, like the web sidebar.
 */
export function AgentHistoryDialog({
  open,
  onOpenChange,
  groups,
  conversations,
  activeId,
  loading,
  onSelect,
  onNewChat,
  t,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  groups: AgentConversationGroups;
  conversations: readonly AgentConversationSummary[];
  activeId: string | null;
  loading: boolean;
  onSelect(id: string): void;
  onNewChat(): void;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element {
  const indicatorColor = useResolveClassNames("text-muted-foreground").color;
  const plusColor = useResolveClassNames("text-primary-foreground").color;
  const select = (id: string): void => {
    onSelect(id);
    onOpenChange(false);
  };
  const startNew = (): void => {
    onNewChat();
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent accessibilityLabel={t("historyTitle")} className="max-h-[85%]">
        <DialogHeader>
          <DialogTitle>{t("historyTitle")}</DialogTitle>
        </DialogHeader>
        <Button onPress={startNew} className="mt-4 h-11 w-full rounded-xl">
          <Plus size={16} strokeWidth={2} color={plusColor} />
          <Text>{t("newQuestion")}</Text>
        </Button>
        {loading ? (
          <View className="items-center py-6">
            <ActivityIndicator color={indicatorColor} />
          </View>
        ) : conversations.length === 0 ? (
          <View className="py-6">
            <Text className="text-sm font-medium">{t("historyEmpty")}</Text>
            <Text className="mt-1 text-xs leading-5 text-muted-foreground">
              {t("historyEmptyDescription")}
            </Text>
          </View>
        ) : (
          <ScrollView className="mt-4 max-h-80" contentContainerClassName="gap-4">
            {groups.today.length > 0 ? (
              <HistoryGroup
                label={t("today")}
                items={groups.today}
                activeId={activeId}
                fallback={t("conversationTitle")}
                onSelect={select}
              />
            ) : null}
            {groups.earlier.length > 0 ? (
              <HistoryGroup
                label={t("earlier")}
                items={groups.earlier}
                activeId={activeId}
                fallback={t("conversationTitle")}
                onSelect={select}
              />
            ) : null}
          </ScrollView>
        )}
      </DialogContent>
    </Dialog>
  );
}

function HistoryGroup({
  label,
  items,
  activeId,
  fallback,
  onSelect,
}: {
  label: string;
  items: readonly AgentConversationSummary[];
  activeId: string | null;
  fallback: string;
  onSelect(id: string): void;
}): React.JSX.Element {
  return (
    <View className="gap-1">
      <Text className="px-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
        {label}
      </Text>
      {items.map((item) => {
        const selected = item.id === activeId;
        return (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={item.title ?? fallback}
            onPress={() => onSelect(item.id)}
            className={
              "min-h-11 justify-center rounded-lg px-3 py-2.5 active:bg-accent " +
              (selected ? "bg-secondary" : "")
            }
          >
            <Text
              numberOfLines={1}
              className={
                "text-sm leading-5 " +
                (selected ? "font-medium text-secondary-foreground" : "text-foreground/80")
              }
            >
              {item.title ?? fallback}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
