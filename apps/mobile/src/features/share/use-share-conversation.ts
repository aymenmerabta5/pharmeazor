import * as React from "react";
import { useForm } from "@tanstack/react-form";
import { useRouter } from "expo-router";
import { forkSharedConversation } from "./mutations";
import { forkFailureCopyKey, type ShareCopy } from "./model";

/**
 * The visitor's continuation workflow.
 *
 * A fork runs only after the server has admitted the visitor and claimed the
 * new session (same contract as the web share page), so the app never streams
 * into an unowned conversation. The returned session id travels as `?c=`,
 * exactly like the web page's `/agent?c=`; the assistant route reading that
 * param is the conversation workstream's piece, so until it lands the fork
 * still creates the owned copy server-side and the navigation carries its id.
 */
export function useShareConversation(input: {
  readonly token: string;
  readonly signedIn: boolean;
  readonly canContinue: boolean;
  readonly copy: ShareCopy;
}) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const controller = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => controller.current?.abort(), []);

  const form = useForm({
    defaultValues: { message: "" },
    onSubmit: async ({ value }): Promise<void> => {
      const message = value.message.trim();
      if (!message || pending) return;
      if (!input.signedIn) {
        router.push({
          pathname: "/auth/sign-in",
          params: { redirect: `/share/${input.token}` },
        });
        return;
      }
      if (!input.canContinue) {
        router.push("/billing");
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
            router.push({
              pathname: "/auth/sign-in",
              params: { redirect: `/share/${input.token}` },
            });
            return;
          }
          if (result.reason === "plan") {
            router.push("/billing");
            return;
          }
          setError(input.copy[forkFailureCopyKey(result.reason)]);
          return;
        }
        router.replace({ pathname: "/assistant", params: { c: result.sessionId } });
      } catch {
        if (!active.signal.aborted) setError(input.copy.forkFailed);
      } finally {
        if (!active.signal.aborted) setPending(false);
        if (controller.current === active) controller.current = null;
      }
    },
  });

  return {
    form,
    pending,
    error,
    submit: () => {
      void form.handleSubmit();
    },
  };
}

export type ShareConversationWorkflow = ReturnType<typeof useShareConversation>;
