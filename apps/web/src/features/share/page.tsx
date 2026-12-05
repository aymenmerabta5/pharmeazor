"use client";
import * as React from "react";
import Link from "next/link";
import { ArrowLeft, Leaf } from "lucide-react";
import { useSurfaceLocale, useSurfaceTranslations } from "@/lib/translations";
import type { SharedConversation } from "./model";
import { ShareContinue } from "./components/share-continue";
import { SharedTranscript } from "./components/shared-transcript";
import { useShareConversation } from "./use-share-conversation";

export function SharedConversationPage({
  conversation,
  signedIn,
  verificationRequired,
  canContinue,
}: {
  conversation: SharedConversation;
  signedIn: boolean;
  verificationRequired: boolean;
  canContinue: boolean;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  const locale = useSurfaceLocale();
  const state = useShareConversation({
    token: conversation.token,
    signedIn,
    canContinue,
  });
  const sharedAt = React.useMemo(
    () =>
      new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(
        new Date(conversation.createdAt),
      ),
    [conversation.createdAt, locale],
  );
  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="sticky top-0 z-10 border-b border-border/80 bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-16 w-full max-w-3xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2 font-semibold">
            <span
              aria-hidden
              className="agent-brand-mark inline-flex size-8 items-center justify-center rounded-lg text-primary-foreground"
            >
              <Leaf className="size-4" strokeWidth={1.85} />
            </span>
            {t("pharmeazor")}
          </Link>
          <Link
            href="/agent"
            className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
            {t("sharedConversationBack")}
          </Link>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
        <div className="mb-8">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t("sharedConversation")}
          </p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
            {conversation.title}
          </h1>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="rounded-full border border-border bg-muted px-2.5 py-1 font-medium text-foreground">
              {t("sharedConversationReadOnly")}
            </span>
            <time dateTime={conversation.createdAt}>{sharedAt}</time>
          </div>
        </div>
        <SharedTranscript conversation={conversation} />
        <ShareContinue
          conversation={state}
          signedIn={signedIn}
          verificationRequired={verificationRequired}
          canContinue={canContinue}
        />
        <p className="mt-8 text-center text-[0.6875rem] leading-4 text-muted-foreground">
          {t("sharedConversationDisclaimer")}
        </p>
      </main>
    </div>
  );
}
