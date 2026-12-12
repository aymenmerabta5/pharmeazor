import type * as React from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache, Suspense } from "react";
import { getAgentConversationShare } from "@repo/api/harness";
import { isAdminRole } from "@repo/auth/roles";
import { createRequestApplicationForRequest } from "@repo/services/application";
import { SharedConversationPage } from "@/features/share/page";
import { SharedConversationSkeleton } from "@/features/share/components/shared-conversation-skeleton";
import type { SharedConversation } from "@/features/share/model";
import { canOpenAgent } from "@/lib/agent-access";
import { isLiveSubscription, normalizeBillingSubscriptions } from "@/lib/billing-catalog";
import { getSurfaceTranslations } from "@/lib/translations.server";

/**
 * The metadata and the page body read the same snapshot in one request.
 * `cache` keys the read by token so the second caller reuses the first result
 * instead of hitting the database twice.
 */
const readShare = cache(async (token: string) =>
  getAgentConversationShare(token).catch(() => null),
);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const { token } = await params;
  const share = await readShare(token);
  const t = await getSurfaceTranslations("agent");
  return {
    title: share ? share.title : t("sharedConversation"),
    robots: { index: false, follow: false, nocache: true },
  };
}

/**
 * A read-only public snapshot.
 *
 * The page reads the visitor's identity only to choose between the continuation
 * composer, a sign-in prompt, an email verification prompt, and the plan
 * chooser. The fork route repeats every check server-side before creating a
 * session; this page never grants access by itself.
 */
async function ShareData({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<React.JSX.Element> {
  const { token } = await params;
  const share = await readShare(token);
  if (!share) notFound();

  const application = await createRequestApplicationForRequest(new Headers(await headers()));
  const me = await application.me();
  const principal = application.principal;
  const signedIn = Boolean(me.user);
  const verificationRequired = signedIn && principal?.emailVerified !== true;
  let canContinue = false;
  if (signedIn && principal && !verificationRequired) {
    const snapshot = await application.billing.subscriptions();
    const live = normalizeBillingSubscriptions(snapshot.subscriptions).some((subscription) =>
      isLiveSubscription(subscription),
    );
    canContinue = canOpenAgent({
      hasLiveSubscription: live,
      isAdmin: isAdminRole(principal.role),
    });
  }

  const conversation: SharedConversation = {
    token: share.token,
    title: share.title,
    createdAt: share.createdAt,
    transcript: share.transcript.map((entry) => ({
      role: entry.role,
      text: entry.text,
      ...(typeof entry.blocked === "boolean" ? { blocked: entry.blocked } : {}),
    })),
  };
  return (
    <SharedConversationPage
      conversation={conversation}
      signedIn={signedIn}
      verificationRequired={verificationRequired}
      canContinue={canContinue}
    />
  );
}

export default function ShareTokenRoute({
  params,
}: {
  params: Promise<{ token: string }>;
}): React.JSX.Element {
  return (
    <Suspense fallback={<SharedConversationSkeleton />}>
      <ShareData params={params} />
    </Suspense>
  );
}
