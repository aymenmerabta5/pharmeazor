"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { useSurfaceTranslations } from "@/lib/translations";
import { ShareComposer } from "./share-composer";
import type { useShareConversation } from "../use-share-conversation";

export function ShareContinue({
  conversation,
  signedIn,
  verificationRequired,
  canContinue,
}: {
  conversation: ReturnType<typeof useShareConversation>;
  signedIn: boolean;
  verificationRequired: boolean;
  canContinue: boolean;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  const pathname = usePathname();
  // Signing in from a share must return to this conversation, not the agent.
  const href = !signedIn
    ? `/auth/sign-in?redirect=${encodeURIComponent(pathname)}`
    : verificationRequired
      ? "/auth/verify-email"
      : "/pricing";
  const actionLabel = !signedIn
    ? t("sharedConversationSignIn")
    : verificationRequired
      ? t("sharedConversationVerify")
      : t("sharedConversationPlan");
  return (
    <section
      aria-labelledby="share-continue-title"
      className="mt-12 rounded-2xl border border-border bg-card p-5 shadow-surface sm:p-6"
    >
      <h2 id="share-continue-title" className="text-base font-semibold">
        {t("sharedConversationContinueTitle")}
      </h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        {t("sharedConversationContinueDescription")}
      </p>
      {signedIn && canContinue ? (
        <div className="mt-4">
          <ShareComposer conversation={conversation} />
          {conversation.error ? (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {conversation.error}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="mt-4">
          <Link href={href} className={buttonVariants({ variant: "default", size: "default" })}>
            {actionLabel}
          </Link>
        </div>
      )}
    </section>
  );
}
