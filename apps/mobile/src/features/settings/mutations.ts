"use client";
import {
  identityClient,
  identityPasskeyCapability,
  identityPasskeyClient,
} from "@/lib/auth-client";
import { useAuthOwnedMutation } from "@/hooks/use-auth-owned-mutation";
import { requestQueryAuthScopeRefresh, currentQueryAuthScope } from "@/lib/query-client";
import { useQueryClient } from "@tanstack/react-query";
import { identitySessionsQueryKey, passkeyListQueryKey } from "./queries";

import { orpc } from "@/lib/orpc";
import { identityFailure, type PasskeyInput, type TwoFactorInput } from "./model";

export function useSettingsIdentityRefresh(): () => void {
  const queryClient = useQueryClient();
  return () => requestQueryAuthScopeRefresh(queryClient);
}
export function useUpdateProfileMutation() {
  return useAuthOwnedMutation(async (input: { name: string }) => {
    const result = await identityClient.updateProfile(input);
    if (result.error) throw identityFailure(result.error);
  });
}

export function useChangePasswordMutation() {
  return useAuthOwnedMutation(async (input: { currentPassword: string; newPassword: string }) => {
    const result = await identityClient.changePassword({ ...input, revokeOtherSessions: true });
    if (result.error) throw identityFailure(result.error);
  });
}
export function useTwoFactorMutation() {
  return useAuthOwnedMutation(async (input: TwoFactorInput) => {
    if (input.kind === "enable") {
      const result = await identityClient.enableTwoFactor({ password: input.password });
      if (result.error || !result.data) throw identityFailure(result.error);
      // better-auth returns a discriminated union: it either hands back the
      // TOTP enrolment payload or delegates the challenge to an OTP channel.
      // The server only enables TOTP, so anything else is a configuration
      // change the settings screen cannot complete yet.
      if (result.data.method !== "totp") {
        throw new Error("Two-factor enrolment did not return a TOTP challenge");
      }
      return {
        kind: "challenge" as const,
        totpUri: result.data.totpURI,
        backupCodes: result.data.backupCodes,
      };
    }
    const result =
      input.kind === "verify"
        ? await identityClient.verifyTwoFactor({ code: input.code, trustDevice: false })
        : await identityClient.disableTwoFactor({ password: input.password });
    if (result.error) throw identityFailure(result.error);
    return { kind: "complete" as const, enabled: input.kind === "verify" };
  });
}

/**
 * Whether a native WebAuthn registration ceremony can run on this platform,
 * derived from the auth-client capability so workflow hooks never import the
 * auth client for it. The capability now reports the ceremony supported
 * (dev-build native module / web browser WebAuthn); a device still needs the
 * operator-supplied signing values before a ceremony can *complete*.
 */
export const passkeyRegistrationSupported =
  !identityPasskeyCapability.unsupportedOperationIds.includes("identity.passkey.register");

/**
 * Plain rename adapter: the network call behind the `rename` passkey mutation.
 * Rename needs no ceremony, so it goes through the auth client's own fetch.
 */
export async function renamePasskey(input: { id: string; name: string }): Promise<void> {
  const result = await identityPasskeyClient.rename(input);
  if (result.error) throw identityFailure(result.error);
}

/**
 * Plain delete adapter: the network call behind the `delete` passkey mutation.
 * Delete needs no ceremony, so it goes through the auth client's own fetch.
 */
export async function deletePasskey(input: { id: string }): Promise<void> {
  const result = await identityPasskeyClient.delete(input);
  if (result.error) throw identityFailure(result.error);
}

/**
 * Registration adapter: runs the real split ceremony (generate options ->
 * native/browser WebAuthn -> verify) in `@/adapters/passkey-ceremony` via the
 * auth client's passkey client. A failure at any step throws the server /
 * ceremony error; nothing here pretends a credential was created.
 */
export async function registerPasskey(input: { name?: string } = {}): Promise<void> {
  const result = await identityPasskeyClient.register(input);
  if (result.error) throw identityFailure(result.error);
}

export function usePasskeyMutation() {
  const queryClient = useQueryClient();
  return useAuthOwnedMutation(
    async (input: PasskeyInput) => {
      if (input.kind === "register") {
        await registerPasskey({ name: input.name });
      } else if (input.kind === "rename") {
        await renamePasskey({ id: input.id, name: input.name });
      } else {
        await deletePasskey({ id: input.id });
      }
      return input.kind;
    },
    {
      onSuccess: async () => {
        const scope = currentQueryAuthScope(queryClient);
        if (scope) await queryClient.invalidateQueries({ queryKey: passkeyListQueryKey(scope) });
      },
    },
  );
}

export function useRevokeSessionMutation() {
  const queryClient = useQueryClient();
  return useAuthOwnedMutation(
    async (input: { sessionId: string } | { others: true }) => {
      if ("others" in input) await orpc.identity.sessions.revokeOthers.call({});
      else await orpc.identity.sessions.revoke.call(input);
    },
    {
      onSuccess: async () => {
        const scope = currentQueryAuthScope(queryClient);
        if (scope)
          await queryClient.invalidateQueries({ queryKey: identitySessionsQueryKey(scope) });
      },
    },
  );
}
