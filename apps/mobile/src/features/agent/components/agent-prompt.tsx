import type * as React from "react";
import { View } from "react-native";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { Button } from "@/components/ui/button";
import { firstFormError } from "@/components/form-fields/native-field";
import type { AgentPromptForm } from "../use-agent-prompt";

/**
 * The assistant composer.
 *
 * A rounded field and a 40 px send control sit in one row above the keyboard.
 * The visible label belongs to the empty state, so the input carries its label
 * for assistive technology instead of repeating it over the field.
 */
export function AgentPromptView({
  form,
  pending,
  label,
  placeholder,
  working,
  submitLabel,
  stopLabel,
  onStop,
  rtl,
}: {
  form: AgentPromptForm;
  pending: boolean;
  label: string;
  placeholder: string;
  working: string;
  submitLabel: string;
  stopLabel: string;
  onStop(): void;
  rtl: boolean;
}): React.JSX.Element {
  return (
    <form.Field name="message">
      {(field) => {
        const error = firstFormError(field.state.meta.errors);
        return (
          <View className="gap-1.5">
            <View className="flex-row items-end gap-1 rounded-2xl border border-border/80 bg-card p-2 focus:border-primary/40">
              <Input
                accessibilityLabel={label}
                value={field.state.value}
                onChangeText={field.handleChange}
                onBlur={field.handleBlur}
                placeholder={pending ? working : placeholder}
                editable={!pending}
                multiline
                maxLength={65536}
                className="min-h-11 flex-1 border-0 bg-transparent px-2 py-2.5 text-[15px] leading-6"
              />
              {pending ? (
                <Button
                  size="icon"
                  accessibilityLabel={stopLabel}
                  onPress={onStop}
                  className="size-11 rounded-xl"
                >
                  <View className="size-3.5 rounded-[2px] bg-primary-foreground" />
                </Button>
              ) : (
                <form.Subscribe selector={(state) => Boolean(state.values.message.trim())}>
                  {(hasMessage) => (
                    <Button
                      size="icon"
                      accessibilityLabel={submitLabel}
                      disabled={!hasMessage}
                      onPress={() => void form.handleSubmit()}
                      className="size-11 rounded-xl"
                    >
                      <Text
                        className="text-lg font-semibold text-primary-foreground"
                        style={{ transform: [{ rotate: rtl ? "-45deg" : "45deg" }] }}
                      >
                        ↑
                      </Text>
                    </Button>
                  )}
                </form.Subscribe>
              )}
            </View>
            {error ? (
              <Text accessibilityRole="alert" className="px-2 text-sm text-destructive">
                {error}
              </Text>
            ) : null}
          </View>
        );
      }}
    </form.Field>
  );
}
