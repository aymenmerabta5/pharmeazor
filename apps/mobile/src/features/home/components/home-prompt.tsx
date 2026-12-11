import type * as React from "react";
import { Pressable, View } from "react-native";
import { ArrowUp } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Input } from "@/components/ui/input";
import type { HomePromptForm } from "../use-home-prompt";

/**
 * The home prompt.
 *
 * The same composer grammar as the web assistant: one rounded card, a
 * borderless field, and a filled send control. The whole row is one thumb
 * target, and the send button is at least 44 px square.
 */
export function HomePrompt({
  form,
  label,
  placeholder,
  sendLabel,
  onSend,
}: {
  form: HomePromptForm;
  label: string;
  placeholder: string;
  sendLabel: string;
  rtl: boolean;
  onSend: () => void;
}): React.JSX.Element {
  const activeColor = useResolveClassNames("text-primary-foreground").color;
  const mutedColor = useResolveClassNames("text-muted-foreground").color;
  return (
    <View className="flex-row items-center gap-1 rounded-2xl border border-border/80 bg-card p-2">
      <form.Field name="message">
        {(field) => (
          <Input
            accessibilityLabel={label}
            value={field.state.value}
            onChangeText={field.handleChange}
            onBlur={field.handleBlur}
            placeholder={placeholder}
            returnKeyType="send"
            onSubmitEditing={onSend}
            maxLength={65536}
            className="h-[52px] flex-1 border-0 bg-transparent px-2 text-[15px]"
          />
        )}
      </form.Field>
      <form.Subscribe selector={(state) => Boolean(state.values.message.trim())}>
        {(hasMessage) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={sendLabel}
            accessibilityState={{ disabled: !hasMessage }}
            disabled={!hasMessage}
            onPress={onSend}
            className={
              hasMessage
                ? "size-11 items-center justify-center rounded-xl bg-primary active:bg-primary/90"
                : "size-11 items-center justify-center rounded-xl bg-muted"
            }
          >
            <ArrowUp size={20} strokeWidth={2.2} color={hasMessage ? activeColor : mutedColor} />
          </Pressable>
        )}
      </form.Subscribe>
    </View>
  );
}
