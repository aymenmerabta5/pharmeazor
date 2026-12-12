import * as React from "react";
import { View } from "react-native";
import { Leaf } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Text } from "@/components/ui/text";
import { answerWithheldCopy } from "@/features/agent/answer-withheld-copy";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import type { SharedConversation } from "../model";

/**
 * The immutable snapshot. No tools, files, reasoning, or owner metadata.
 *
 * User turns sit in muted bubbles at the end edge; assistant turns carry the
 * brand mark, mirroring the web transcript. The speaker is named for assistive
 * technology on every entry, as the web page's visually-hidden labels do.
 */
export function SharedTranscript({
  conversation,
}: {
  conversation: SharedConversation;
}): React.JSX.Element {
  const t = useTranslations("agent");
  const { locale } = usePlatformI18n();
  const you = useTranslations("workspace")("you");
  const brand = useTranslations("header")("productName");
  const leafColor = useResolveClassNames("text-primary-foreground").color;
  return (
    <View accessibilityLabel={t("conversationLabel")} className="gap-8">
      {conversation.transcript.map((entry, index) =>
        entry.role === "user" ? (
          <View key={index} className="max-w-[85%] self-end rounded-2xl bg-muted px-4 py-3">
            <Text
              accessibilityLabel={`${you}: ${entry.text}`}
              style={{ writingDirection: "auto" }}
              className="text-[15px] leading-7 text-foreground"
            >
              {entry.text}
            </Text>
          </View>
        ) : (
          <View key={index} className="w-full">
            <View className="mb-2 flex-row items-center gap-2">
              <View
                accessibilityElementsHidden
                className="size-6 items-center justify-center rounded-md bg-primary"
              >
                <Leaf size={14} strokeWidth={1.85} color={leafColor} />
              </View>
              <Text className="text-xs font-medium text-muted-foreground">{brand}</Text>
            </View>
            <Text
              accessibilityLabel={`${brand}: ${entry.blocked === true ? answerWithheldCopy(locale) : entry.text}`}
              style={{ writingDirection: "auto" }}
              className="text-[15px] leading-7 text-foreground/90"
            >
              {entry.blocked === true ? answerWithheldCopy(locale) : entry.text}
            </Text>
          </View>
        ),
      )}
    </View>
  );
}
