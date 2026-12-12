/** The first readable message in a field's error list, if it carries one. */
export function fieldErrorText(errors: readonly unknown[]): string | null {
  for (const error of errors) {
    if (typeof error === "string" && error.length > 0) return error;
    if (error && typeof error === "object" && "message" in error) {
      const message = (error as { message?: unknown }).message;
      if (typeof message === "string" && message.length > 0) return message;
    }
  }
  return null;
}
