import { useSyncExternalStore } from "react";
import { initialPromptSnapshot, subscribeInitialPrompt } from "./initial-prompt";

/** The pending home-screen question, if any. */
export function usePendingInitialPrompt(): string | null {
  return useSyncExternalStore(subscribeInitialPrompt, initialPromptSnapshot, () => null);
}
