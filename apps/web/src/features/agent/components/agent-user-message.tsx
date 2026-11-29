"use client";
import type * as React from "react";
import { FileText } from "lucide-react";
import { Bubble, BubbleContent, MessageScrollerItem } from "@/components/ui/chat";
import { cn } from "@/lib/utils";
import { useSurfaceTranslations } from "@/lib/translations";
import { messageAttachments, messageText, type AgentMessageLike } from "../model";

/** One question the person asked, with the files they attached to it. */
export function AgentUserMessage({
  message,
}: {
  message: AgentMessageLike;
}): React.JSX.Element | null {
  const t = useSurfaceTranslations("agent");
  const text = messageText(message);
  const files = messageAttachments(message);
  if (!text && files.length === 0) return null;
  return (
    <MessageScrollerItem id={message.id} messageId={message.id} scrollAnchor>
      <div className="flex w-full justify-end">
        <Bubble
          variant="muted"
          align="end"
          className="max-w-[540px] rounded-xl bg-muted px-5 py-3.5 text-[0.9375rem] leading-6 text-foreground shadow-none"
        >
          <BubbleContent>
            {text ? <span dir="auto">{text}</span> : null}
            {files.length > 0 ? (
              <ul className={cn("flex flex-wrap gap-1.5", text && "mt-2")}>
                {files.map((file) => (
                  <li
                    key={file.id}
                    className="flex max-w-full items-center gap-1.5 rounded-md border border-border/70 bg-background/70 px-2 py-1 text-xs leading-5"
                  >
                    <FileText className="size-3.5 shrink-0" aria-hidden />
                    <span className="truncate" dir="auto">
                      {file.name || t("attachmentFallback")}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </BubbleContent>
        </Bubble>
      </div>
    </MessageScrollerItem>
  );
}
