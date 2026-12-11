"use client";
import * as React from "react";
import { ArrowUp, Loader2, Paperclip, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InputGroupTextarea } from "@/components/ui/input-group";
import { useSurfaceTranslations } from "@/lib/translations";
import type { AgentAttachment } from "../use-agent-attachments";
import { AgentAttachmentList } from "./agent-attachment-list";

const ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.txt,.csv,.md,image/jpeg,image/png,image/gif,image/webp";

export function AgentComposer({
  input,
  onInputChange,
  onSend,
  onStop,
  busy,
  cancelling,
  canSend,
  files,
  onAddFiles,
  onRemoveFile,
}: {
  input: string;
  onInputChange(value: string): void;
  onSend(): void;
  onStop(): void;
  busy: boolean;
  cancelling: boolean;
  canSend: boolean;
  files: readonly AgentAttachment[];
  onAddFiles(files: FileList): void;
  onRemoveFile(id: string): void;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  // Grow with the prompt up to a cap, then scroll. Reset to auto first so the
  // height can also shrink when the reader deletes lines.
  React.useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
  }, [input]);
  return (
    <form
      className="agent-composer flex w-full flex-col gap-2 rounded-2xl border border-border/80 bg-card p-2 transition-[border-color,box-shadow] focus-within:border-primary/40 focus-within:ring-2 focus-within:ring-primary/15"
      onSubmit={(event) => {
        event.preventDefault();
        onSend();
      }}
    >
      <AgentAttachmentList files={files} onRemove={onRemoveFile} />
      <div className="flex items-end gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t("attachFiles")}
          title={t("attachHint")}
          onClick={() => fileInputRef.current?.click()}
          className="size-11 shrink-0 rounded-xl text-muted-foreground shadow-none hover:bg-muted hover:text-foreground"
        >
          <Paperclip className="size-5" aria-hidden />
        </Button>
        <label htmlFor="agent-prompt" className="sr-only">
          {t("messageLabel")}
        </label>
        <InputGroupTextarea
          ref={textareaRef}
          id="agent-prompt"
          dir="auto"
          rows={1}
          value={input}
          onChange={(event) => onInputChange(event.target.value)}
          onKeyDown={(event) => {
            // Enter sends; Shift+Enter keeps the newline the reader typed. An
            // input method composing text owns Enter until it commits.
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (!busy && canSend) onSend();
          }}
          placeholder={busy ? t("workingPlaceholder") : t("homePlaceholder")}
          autoComplete="off"
          enterKeyHint="send"
          aria-busy={busy}
          className="max-h-40 min-h-0 flex-1 resize-none overflow-y-auto rounded-none border-0 bg-transparent px-0 py-3 pe-2 text-[0.9375rem] leading-6 shadow-none placeholder:text-muted-foreground/85 focus-visible:border-0 focus-visible:ring-0 focus-visible:ring-offset-0 md:text-[0.9375rem]"
        />
        {busy ? (
          <Button
            type="button"
            size="icon"
            onClick={onStop}
            disabled={cancelling}
            aria-busy={cancelling}
            aria-label={cancelling ? t("stopping") : t("stop")}
            className="size-11 shrink-0 rounded-xl border-0 bg-primary text-primary-foreground shadow-none hover:bg-primary/90"
          >
            {cancelling ? (
              <Loader2 className="size-5 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <Square className="size-4 fill-current" aria-hidden />
            )}
          </Button>
        ) : (
          <Button
            type="submit"
            size="icon"
            disabled={!canSend}
            aria-label={t("send")}
            className="size-11 shrink-0 rounded-xl border-0 bg-primary text-primary-foreground shadow-none hover:bg-primary/90"
          >
            <ArrowUp className="size-5" strokeWidth={2.2} aria-hidden />
          </Button>
        )}
      </div>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={ACCEPT}
        className="sr-only"
        aria-hidden
        tabIndex={-1}
        onChange={(event) => {
          const selected = event.target.files;
          if (selected && selected.length > 0) onAddFiles(selected);
          event.target.value = "";
        }}
      />
    </form>
  );
}
