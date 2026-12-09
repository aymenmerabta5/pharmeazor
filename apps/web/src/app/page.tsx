import type * as React from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { isAdminRole } from "@repo/auth/roles";
import { createRequestApplicationForRequest } from "@repo/services/application";
import { HomePage } from "@/features/home/page";
import { LandingSkeleton } from "@/features/home/components/landing-skeleton";
import { canOpenAgent } from "@/lib/agent-access";
import { isLiveSubscription, normalizeBillingSubscriptions } from "@/lib/billing-catalog";
import { RequestLocalizedMetadataBoundary } from "@/lib/request-localized-metadata";
import { hasSessionCookie } from "@/server/session-cookie";

/**
 * Redirect a signed-in subscriber or administrator into the product.
 *
 * This is the only dynamic part of the landing page: it runs after a session
 * cookie is present, and it owns the redirect decision.
 */
async function LandingSessionRedirect({
  requestHeaders,
}: {
  requestHeaders: Headers;
}): Promise<React.JSX.Element> {
  const application = await createRequestApplicationForRequest(requestHeaders);
  const me = await application.me();
  if (me.user && application.principal?.emailVerified) {
    const isAdmin = isAdminRole(application.principal.role);
    const snapshot = await application.billing.subscriptions();
    const live = normalizeBillingSubscriptions(snapshot.subscriptions).some((subscription) =>
      isLiveSubscription(subscription),
    );
    if (canOpenAgent({ hasLiveSubscription: live, isAdmin })) redirect("/agent");
  }
  return <HomePage signedIn={Boolean(me.user)} />;
}

/**
 * The public landing page.
 *
 * A subscriber who reaches `/` is already inside the product, so the server
 * sends them to the agent instead of showing the sales page again. An
 * administrator is sent there too: the assistant is sponsored for that role,
 * so the pricing page is not a step they need. Anonymous visitors have no
 * session cookie, so the application read is skipped for them entirely.
 */
async function LandingData(): Promise<React.JSX.Element> {
  const requestHeaders = new Headers(await headers());
  if (!hasSessionCookie(requestHeaders)) return <HomePage signedIn={false} />;
  return <LandingSessionRedirect requestHeaders={requestHeaders} />;
}

function LandingLoading(): React.JSX.Element {
  return <LandingSkeleton />;
}

export default function Page(): React.JSX.Element {
  return (
    <>
      <RequestLocalizedMetadataBoundary />
      <Suspense fallback={<LandingLoading />}>
        <LandingData />
      </Suspense>
    </>
  );
}
