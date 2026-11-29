"use client";
import type * as React from "react";
import { FileText, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useSurfaceTranslations } from "@/lib/translations";
import type { AgentAttachment } from "../use-agent-attachments";

/** The files staged above the prompt, including the ones that cannot be sent. */
export function AgentAttachmentList({
  files,
  onRemove,
}: {
  files: readonly AgentAttachment[];
  onRemove(id: string): void;
}): React.JSX.Element | null {
  const t = useSurfaceTranslations("agent");
  if (files.length === 0) return null;
  const errorText = (item: AgentAttachment): string | null => {
    switch (item.error) {
      case "empty":
        return t("attachmentEmpty", { name: item.name });
      case "tooLarge":
        return t("attachmentTooLarge", { name: item.name });
      case "unsupported":
        return t("attachmentUnsupported", { name: item.name });
      case "tooMany":
        return t("attachmentTooMany");
      case "totalTooLarge":
        return t("attachmentTotalTooLarge");
      default:
        return null;
    }
  };
  return (
    <ul aria-label={t("attachmentLabel")} className="flex flex-wrap gap-1.5 px-1 pt-1">
      {files.map((item) => {
        const error = errorText(item);
        return (
          <li
            key={item.id}
            className={cn(
              "flex max-w-full items-start gap-1.5 rounded-lg border py-1 pe-1 ps-2 text-xs leading-5",
              error
                ? "border-destructive/40 bg-destructive/5 text-destructive"
                : "border-border/80 bg-muted/60 text-foreground",
            )}
          >
            {item.previewUrl ? (
              <img
                src={item.previewUrl}
                alt=""
                className="mt-0.5 size-5 shrink-0 rounded object-cover"
              />
            ) : (
              <FileText className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            )}
            <span className="min-w-0 flex-1 py-0.5">
              <span className="block truncate" dir="auto">
                {item.name || t("attachmentFallback")}
              </span>
              {error ? (
                <span className="block text-[0.6875rem] text-destructive">{error}</span>
              ) : null}
            </span>
            <button
              type="button"
              aria-label={t("attachmentRemove", { name: item.name })}
              onClick={() => onRemove(item.id)}
              className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
