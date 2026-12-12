import type * as React from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { createRequestApplicationForRequest } from "@repo/services/application";
import { RequestOwnedSnapshot } from "@/components/request-owned-snapshot";
import { PaymentLinkSection } from "@/features/account-billing/payment-link-section";
import { AdminQueueSkeleton } from "@/features/manual-payments/components/admin-queue-skeleton";
import { ManualAdminQueue } from "@/features/manual-payments/admin-queue";
import { normalizeBillingPlans } from "@/lib/billing-catalog";
import { RequestLocalizedMetadataBoundary } from "@/lib/request-localized-metadata";

/**
 * The payments administration page.
 *
 * The admin layout already requires an administrator, so this page only
 * fixes the account that owns the request, reads the plan catalog for the
 * payment-link card, and renders the transfer review queue above it.
 */
async function PaymentsData(): Promise<React.JSX.Element> {
  const application = await createRequestApplicationForRequest(new Headers(await headers()));
  const principal = application.principal;
  if (!principal) redirect("/auth/sign-in");
  const catalog = await application.billing.plans();
  const scope = {
    userId: principal.identityUserId,
    sessionId: principal.sessionId,
    tenantId: principal.activeOrganizationId,
    teamId: principal.activeTeamId,
  };
  return (
    <RequestOwnedSnapshot scope={scope} fallback={<AdminQueueSkeleton />}>
      <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-5 py-8 sm:px-8 lg:px-10">
        <ManualAdminQueue />
        <PaymentLinkSection plans={normalizeBillingPlans(catalog.plans)} />
      </main>
    </RequestOwnedSnapshot>
  );
}

export default function AdminPaymentsPage(): React.JSX.Element {
  return (
    <>
      <RequestLocalizedMetadataBoundary />
      <Suspense fallback={<AdminQueueSkeleton />}>
        <PaymentsData />
      </Suspense>
    </>
  );
}
