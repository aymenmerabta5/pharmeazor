"use client";
import { useState } from "react";
import { useAppForm } from "@/components/ui/form";
import { createSignInSchema } from "@/lib/auth-validation";
import { isEmailNotVerifiedError } from "@/lib/auth-model";
import { useSurfaceTranslations } from "@/lib/translations";
import { signInWithEmail } from "./mutations";
import { useAuthCaptcha } from "./use-auth-captcha";
import { useAuthIntent } from "./use-auth-intent";
import { useAuthMethods } from "./use-auth-methods";
import { useAuthNavigation } from "./use-auth-navigation";

export function useSignInForm() {
  const intent = useAuthIntent();
  const navigation = useAuthNavigation();
  const t = useSurfaceTranslations("auth");
  const captcha = useAuthCaptcha();
  const [error, setError] = useState<string | null>(null);
  const [needsVerification, setNeedsVerification] = useState(false);
  const methods = useAuthMethods(
    intent,
    "signIn",
    () => setError(null),
    (twoFactor) => navigation.afterSignIn(twoFactor),
  );
  const form = useAppForm({
    defaultValues: { email: "", password: "" },
    validators: {
      onSubmit: createSignInSchema({
        invalidEmail: t("validation.invalidEmail"),
        passwordRequired: t("validation.passwordRequired"),
        passwordTooShort: t("validation.passwordTooShort"),
        passwordTooLong: t("validation.passwordTooLong"),
      }),
    },
    onSubmit: async ({ value }) => {
      if (captcha.enabled && !captcha.token) {
        setError(t("captcha.required"));
        return;
      }
      const ticket = intent.begin();
      if (!ticket) return;
      setError(null);
      setNeedsVerification(false);
      methods.reset();
      try {
        const result = await signInWithEmail({
          ...value,
          captchaToken: captcha.token ?? undefined,
        });
        if (!ticket.isCurrent()) return;
        if (result.error) {
          if (isEmailNotVerifiedError(result.error)) {
            setNeedsVerification(true);
            setError(t("signIn.emailNotVerified"));
          } else {
            setError(t("signIn.genericError"));
          }
          return;
        }
        const data = result.data;
        const twoFactor =
          typeof data === "object" &&
          data !== null &&
          "twoFactorRedirect" in data &&
          data.twoFactorRedirect === true;
        await navigation.afterSignIn(twoFactor);
      } catch {
        if (ticket.isCurrent()) setError(t("signIn.genericError"));
      } finally {
        captcha.reset();
        ticket.finish();
      }
    },
  });
  return { form, error, needsVerification, methods, captcha };
}
