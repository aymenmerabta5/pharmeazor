/**
 * One-shot handoff of a question from the home screen to the assistant tab.
 *
 * The tab stays mounted, so the prompt cannot travel as a route parameter:
 * that would leave the question in the URL until it is cleared and expose it to
 * link handling. This in-memory store is read once and cleared before the send.
 * It is a pure store; `use-pending-initial-prompt.ts` owns the React binding.
 */
let pendingPrompt: string | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function subscribeInitialPrompt(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function initialPromptSnapshot(): string | null {
  return pendingPrompt;
}

export function enqueueInitialPrompt(prompt: string): void {
  const value = prompt.trim();
  if (!value) return;
  pendingPrompt = value;
  emit();
}

export function consumeInitialPrompt(): void {
  if (pendingPrompt === null) return;
  pendingPrompt = null;
  emit();
}
