/**
 * Imperative toast store, modelled on the web app's Sonner calls.
 *
 * Hooks and other non-rendering code call `toast.success(...)` /
 * `toast.error(...)` with already-localized copy; `ToastProvider` (in
 * `@/components/ui/toast`) subscribes and renders the stack. Keeping the
 * store free of React lets feature hooks fire toasts without importing UI.
 */

export type ToastKind = "success" | "error" | "info";

export interface ToastAction {
  label: string;
  onPress?: () => void;
  /** Sonner-compatible alias accepted from web-shaped call sites. */
  onClick?: () => void;
}

export interface ToastOptions {
  action?: ToastAction;
  description?: string;
  duration?: number;
}

export interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
  description?: string;
  action?: ToastAction;
  duration: number;
}

export type ToastListener = (item: ToastItem) => void;

const listeners = new Set<ToastListener>();
let nextId = 1;

export function subscribeToasts(listener: ToastListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function showToast(kind: ToastKind, message: string, options?: ToastOptions): number {
  const item: ToastItem = {
    id: nextId++,
    kind,
    message,
    description: options?.description,
    action: options?.action,
    duration: options?.duration ?? 3500,
  };
  for (const listener of listeners) listener(item);
  return item.id;
}

export const toast = {
  success(message: string, options?: ToastOptions): number {
    return showToast("success", message, options);
  },
  error(message: string, options?: ToastOptions): number {
    return showToast("error", message, options);
  },
  info(message: string, options?: ToastOptions): number {
    return showToast("info", message, options);
  },
} as const;
