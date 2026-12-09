import { useForm } from "@tanstack/react-form";
import { useRouter } from "expo-router";
import { enqueueInitialPrompt } from "@/features/agent/initial-prompt";

/**
 * The home prompt is a shortcut into the assistant, not a second chat.
 *
 * Submitting stores nothing on disk: the question is handed to the assistant
 * through a one-shot in-memory store, the assistant owns the conversation, and
 * the home screen stays a clean starting point when the user comes back.
 */
export function useHomePrompt() {
  const router = useRouter();

  function ask(question: string): void {
    const prompt = question.trim();
    if (!prompt) return;
    enqueueInitialPrompt(prompt);
    router.push("/assistant");
  }

  const form = useForm({
    defaultValues: { message: "" },
    onSubmit: ({ value }) => {
      ask(value.message);
    },
  });

  return { form, ask };
}

export type HomePromptForm = ReturnType<typeof useHomePrompt>["form"];
