"use client";
import * as React from "react";
import { useSurfaceTranslations } from "@/lib/translations";
import type { IdentityOAuthProvider } from "@/lib/auth-model";
import { signInWithOAuth, signInWithPasskey } from "./mutations";
import type { AuthIntent } from "./use-auth-intent";

type MethodState =
  | { phase: "idle" }
  | { phase: "running"; method: "oauth" | "passkey" }
  | { phase: "failed"; message: string };
export function useAuthMethods(
  intent: AuthIntent,
  scope: "signIn" | "signUp",
  onStart: () => void = () => {},
  onAuthenticated: (twoFactor: boolean) => void | Promise<void> = () => {},
) {
  const t = useSurfaceTranslations("auth");
  const [state, dispatch] = React.useReducer((_state: MethodState, next: MethodState) => next, {
    phase: "idle",
  } as MethodState);
  async function onOAuth(provider: IdentityOAuthProvider): Promise<void> {
    const ticket = intent.begin();
    if (!ticket) return;
    onStart();
    dispatch({ phase: "running", method: "oauth" });
    try {
      const result = await signInWithOAuth(provider);
      if (ticket.isCurrent())
        dispatch(
          result.error
            ? {
                phase: "failed",
                message: t(scope === "signIn" ? "signIn.genericError" : "signUp.genericError"),
              }
            : { phase: "idle" },
        );
    } catch {
      if (ticket.isCurrent())
        dispatch({
          phase: "failed",
          message: t(scope === "signIn" ? "signIn.genericError" : "signUp.genericError"),
        });
    } finally {
      ticket.finish();
    }
  }

  async function onPasskey(): Promise<void> {
    const ticket = intent.begin();
    if (!ticket) return;
    onStart();
    dispatch({ phase: "running", method: "passkey" });
    try {
      const result = await signInWithPasskey();
      if (!ticket.isCurrent()) return;
      if (result.error) {
        dispatch({ phase: "failed", message: t("signIn.passkeyError") });
        return;
      }
      const data = result.data;
      const twoFactor =
        typeof data === "object" &&
        data !== null &&
        "twoFactorRedirect" in data &&
        data.twoFactorRedirect === true;
      await onAuthenticated(twoFactor);
      if (ticket.isCurrent()) dispatch({ phase: "idle" });
    } catch {
      if (ticket.isCurrent()) dispatch({ phase: "failed", message: t("signIn.passkeyError") });
    } finally {
      ticket.finish();
    }
  }

  return {
    onOAuth,
    onPasskey,
    pending: state.phase === "running",
    passkeyPending: state.phase === "running" && state.method === "passkey",
    error: state.phase === "failed" ? state.message : null,
    reset: () => dispatch({ phase: "idle" }),
  };
}
