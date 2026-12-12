import type * as React from "react";
import { View } from "react-native";
import { ArrowUp, Paperclip } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { Button } from "@/components/ui/button";
import { firstFormError } from "@/components/form-fields/native-field";
import type { AgentPromptForm } from "../use-agent-prompt";
import type { AgentAttachment } from "../use-agent-attachments";
import type { NamespaceTranslate } from "@/lib/i18n";
import { AgentAttachmentList } from "./agent-attachment-list";

/**
 * The assistant composer.
 *
 * Staged attachments sit above the prompt row, ready files make an
 * attachment-only message submittable, and the attach control opens the
 * system picker for the same types the web composer accepts. A rounded
 * field and a 44 px (size-11) send control sit in one row above the
 * keyboard. The visible label belongs to the empty state, so the input carries
 * its label for assistive technology instead of repeating it over the field.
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
  files,
  readyCount,
  attachLabel,
  attachHint,
  onAttach,
  onRemoveFile,
  t,
}: {
  form: AgentPromptForm;
  pending: boolean;
  label: string;
  placeholder: string;
  working: string;
  submitLabel: string;
  stopLabel: string;
  onStop(): void;
  files: readonly AgentAttachment[];
  readyCount: number;
  attachLabel: string;
  attachHint: string;
  onAttach(): void;
  onRemoveFile(id: string): void;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element {
  const arrowColor = useResolveClassNames("text-primary-foreground").color;
  const attachColor = useResolveClassNames("text-muted-foreground").color;
  return (
    <form.Field name="message">
      {(field) => {
        const error = firstFormError(field.state.meta.errors);
        return (
          <View className="gap-1.5">
            <View className="gap-2 rounded-2xl border border-border/80 bg-card p-2 focus:border-primary/40">
              <AgentAttachmentList files={files} onRemove={onRemoveFile} t={t} />
              <View className="flex-row items-end gap-1">
                <Button
                  size="icon"
                  variant="ghost"
                  accessibilityLabel={attachLabel}
                  accessibilityHint={attachHint}
                  onPress={onAttach}
                  className="size-11 shrink-0 rounded-xl"
                >
                  <Paperclip size={20} color={attachColor} />
                </Button>
                <Input
                  style={{ writingDirection: "auto" }}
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
                    className="size-11 shrink-0 rounded-xl"
                  >
                    <View className="size-3.5 rounded-[2px] bg-primary-foreground" />
                  </Button>
                ) : (
                  <form.Subscribe selector={(state) => Boolean(state.values.message.trim())}>
                    {(hasMessage) => (
                      <Button
                        size="icon"
                        accessibilityLabel={submitLabel}
                        disabled={!hasMessage && readyCount === 0}
                        onPress={() => void form.handleSubmit()}
                        className="size-11 shrink-0 rounded-xl"
                      >
                        <ArrowUp size={20} strokeWidth={2.2} color={arrowColor} />
                      </Button>
                    )}
                  </form.Subscribe>
                )}
              </View>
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
