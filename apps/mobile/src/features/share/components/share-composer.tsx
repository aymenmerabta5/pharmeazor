import * as React from "react";
import { ActivityIndicator, View } from "react-native";
import { ArrowUp } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import type { ShareCopy } from "../model";
import type { ShareConversationWorkflow } from "../use-share-conversation";

/**
 * The visitor's first private message, which starts the fork.
 *
 * Mirrors the web composer: one rounded field, the disclaimer inside it, and
 * a single 44 px send control. The field label is carried for assistive
 * technology; the working state replaces the placeholder while the fork runs.
 */
export function ShareComposer({
  workflow,
  copy,
  label,
  sendLabel,
}: {
  workflow: ShareConversationWorkflow;
  copy: ShareCopy;
  label: string;
  sendLabel: string;
}): React.JSX.Element {
  const { form, pending } = workflow;
  const arrowColor = useResolveClassNames("text-primary-foreground").color;
  return (
    <form.Field name="message">
      {(field) => (
        <View className="gap-1.5">
          <View className="flex-row items-end gap-1 rounded-2xl border border-border/80 bg-card p-2">
            <Input
              accessibilityLabel={label}
              value={field.state.value}
              onChangeText={field.handleChange}
              onBlur={field.handleBlur}
              placeholder={pending ? copy.forking : copy.askPlaceholder}
              editable={!pending}
              multiline
              maxLength={8000}
              className="min-h-11 flex-1 border-0 bg-transparent px-2 py-2.5 text-[15px] leading-6"
            />
            <form.Subscribe selector={(state) => Boolean(state.values.message.trim())}>
              {(hasMessage) => (
                <Button
                  size="icon"
                  accessibilityLabel={pending ? copy.forking : sendLabel}
                  disabled={!hasMessage || pending}
                  onPress={workflow.submit}
                  className="size-11 rounded-xl"
                >
                  {pending ? (
                    <ActivityIndicator accessibilityElementsHidden color={arrowColor} />
                  ) : (
                    <ArrowUp size={20} strokeWidth={2.2} color={arrowColor} />
                  )}
                </Button>
              )}
            </form.Subscribe>
          </View>
          <Text className="text-[11px] leading-4 text-muted-foreground">{copy.disclaimer}</Text>
        </View>
      )}
    </form.Field>
  );
}
