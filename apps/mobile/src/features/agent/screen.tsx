import type * as React from "react";
import { useRouter } from "expo-router";
import { AgentSession } from "./agent-session";
import { useAgentScope } from "./use-agent-scope";

/**
 * The agent route screen: resolves the account scope, then mounts the
 * per-owner `AgentSession` keyed by that scope so a new owner never inherits
 * the previous session's conversation state.
 */
export function AgentScreen({
  initialPrompt,
  onInitialPromptConsumed,
  initialConversationId,
}: {
  initialPrompt?: string;
  onInitialPromptConsumed?: () => void;
  /** Session named by a deep link (share fork `?c=`), resumed once entitled. */
  initialConversationId?: string;
}): React.JSX.Element {
  const scope = useAgentScope();
  const router = useRouter();
  return (
    <AgentSession
      key={`${scope.key}:${scope.ownerId ?? "anonymous"}`}
      ownerId={scope.ownerId}
      phase={scope.phase}
      subscribed={scope.subscribed}
      entitlementPending={scope.entitlementPending}
      entitlementError={scope.entitlementError}
      onRetryEntitlement={scope.retryEntitlement}
      account={{
        initials: scope.initials,
        name: scope.name,
        email: scope.email,
        planName: scope.planName,
      }}
      onManagePlan={() => router.push("/billing")}
      initialPrompt={initialPrompt}
      onInitialPromptConsumed={onInitialPromptConsumed}
      initialConversationId={initialConversationId}
    />
  );
}
