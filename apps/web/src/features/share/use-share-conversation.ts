"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { useAppForm, useStore } from "@/components/ui/form";
import { useSurfaceTranslations } from "@/lib/translations";
import { forkSharedConversation, type ShareForkFailure } from "./mutations";

function failureMessageKey(
  reason: ShareForkFailure,
):
  | "sharedConversationSignIn"
  | "sharedConversationPlan"
  | "sharedConversationQuota"
  | "sharedConversationRate"
  | "sharedConversationMissing"
  | "sharedConversationForkFailed" {
  switch (reason) {
    case "auth":
    case "awaiting_verification":
      return "sharedConversationSignIn";
    case "plan":
      return "sharedConversationPlan";
    case "quota":
      return "sharedConversationQuota";
    case "rate":
      return "sharedConversationRate";
    case "missing":
      return "sharedConversationMissing";
    case "unavailable":
    case "failed":
      return "sharedConversationForkFailed";
  }
}

/**
 * The visitor's continuation workflow.
 *
 * A fork runs only after the server has admitted the visitor and claimed the
 * new session, so the page never streams into an unowned conversation. The
 * returned session id is the same durable cursor `/agent?c=` resumes.
 */
export function useShareConversation(input: {
  readonly token: string;
  readonly signedIn: boolean;
  readonly canContinue: boolean;
}) {
  const t = useSurfaceTranslations("agent");
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const controller = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => controller.current?.abort(), []);

  const form = useAppForm({
    defaultValues: { message: "" },
    onSubmit: async ({ value }): Promise<void> => {
      const message = value.message.trim();
      if (!message || pending) return;
      if (!input.signedIn) {
        router.push("/auth/sign-in");
        return;
      }
      if (!input.canContinue) {
        router.push("/pricing");
        return;
      }
      setPending(true);
      setError(null);
      controller.current?.abort();
      const active = new AbortController();
      controller.current = active;
      try {
        const result = await forkSharedConversation({
          token: input.token,
          message,
          signal: active.signal,
        });
        if (active.signal.aborted) return;
        if (!result.ok) {
          if (result.reason === "auth" || result.reason === "awaiting_verification") {
            router.push("/auth/sign-in");
            return;
          }
          if (result.reason === "plan") {
            router.push("/pricing");
            return;
          }
          setError(t(failureMessageKey(result.reason)));
          return;
        }
        router.push(`/agent?c=${encodeURIComponent(result.sessionId)}`);
      } catch {
        if (!active.signal.aborted) setError(t("sharedConversationForkFailed"));
      } finally {
        if (!active.signal.aborted) setPending(false);
        if (controller.current === active) controller.current = null;
      }
    },
  });
  const inputValue = useStore(form.store, (state) => state.values.message);
  return {
    form,
    input: inputValue,
    setInput: (value: string) => form.setFieldValue("message", value),
    submit: () => {
      void form.handleSubmit();
    },
    pending,
    error,
  };
}
