import type * as React from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { AgentQuotaSnapshot } from "@repo/contracts";
import {
  createRequestApplicationForRequest,
  type RequestApplication,
} from "@repo/services/application";
import { RequestOwnedSnapshot } from "@/components/request-owned-snapshot";
import { SettingsSkeleton } from "@/features/settings/components/settings-skeleton";
import { ProfileCard } from "@/features/settings/profile-card";
import { PasswordCard } from "@/features/settings/password-card";
import { TwoFactorCard } from "@/features/settings/two-factor-card";
import { PasskeyCard } from "@/features/settings/passkey-card";
import { DangerZoneCard } from "@/features/account-deletion/account-deletion";
import { SessionsCard } from "@/features/settings/sessions-card";
import { QuotaCard } from "@/features/settings/quota-card";

async function loadQuota(application: RequestApplication): Promise<AgentQuotaSnapshot | null> {
  try {
    return await application.agent.quota();
  } catch {
    // The quota is informative; a failed read must not take settings down.
    return null;
  }
}

async function SettingsData(): Promise<React.JSX.Element> {
  const application = await createRequestApplicationForRequest(new Headers(await headers()));
  const me = await application.me();
  const principal = application.principal;
  if (!me.user || !principal) redirect("/auth/sign-in");
  const initialScope = {
    userId: principal.identityUserId,
    sessionId: principal.sessionId,
    tenantId: principal.activeOrganizationId,
    teamId: principal.activeTeamId,
  };
  const [initialSessions, quota] = await Promise.all([
    application.identity.sessions.list(),
    loadQuota(application),
  ]);
  return (
    <RequestOwnedSnapshot scope={initialScope} fallback={<SettingsSkeleton />}>
      <div className="flex min-w-0 flex-col gap-6">
        <ProfileCard initialUser={me.user} />
        <QuotaCard snapshot={quota} />
        <div className="grid items-start gap-6 xl:grid-cols-2">
          <PasswordCard />
          <TwoFactorCard />
        </div>
        <PasskeyCard />
        <SessionsCard initialSessions={initialSessions} initialScope={initialScope} />
        <DangerZoneCard />
      </div>
    </RequestOwnedSnapshot>
  );
}

export default function SettingsPage(): React.JSX.Element {
  return (
    <Suspense fallback={<SettingsSkeleton />}>
      <SettingsData />
    </Suspense>
  );
}
