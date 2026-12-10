import type * as React from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";

/**
 * The controls under an answer.
 *
 * Copy reports its real outcome: the label only says the answer was copied
 * after the clipboard write succeeded, and a failed write says so instead.
 * Retry re-asks the last prompt and is offered only on the last settled answer.
 */
export function AgentAnswerControls({
  copied,
  copyFailed,
  canCopy,
  canRetry,
  onCopy,
  onRetry,
  t,
}: {
  copied: boolean;
  copyFailed: boolean;
  canCopy: boolean;
  canRetry: boolean;
  onCopy(): void;
  onRetry(): void;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element {
  return (
    <View className="mt-3 flex-row flex-wrap items-center gap-1">
      <Button
        variant="ghost"
        size="sm"
        disabled={!canCopy}
        accessibilityLabel={copied ? t("answerCopied") : t("copyAnswer")}
        onPress={onCopy}
      >
        <Text>{copied ? t("answerCopied") : t("copyAnswer")}</Text>
      </Button>
      {canRetry ? (
        <Button variant="ghost" size="sm" accessibilityLabel={t("retryAnswer")} onPress={onRetry}>
          <Text>{t("retryAnswer")}</Text>
        </Button>
      ) : null}
      {copyFailed ? (
        <Text accessibilityLiveRegion="polite" className="text-xs text-destructive">
          {t("copyFailed")}
        </Text>
      ) : null}
    </View>
  );
}
