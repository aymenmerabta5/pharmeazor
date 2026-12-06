import { collectGroqApiKeys } from "../providers/groq/keys";

export class MissingEnvError extends Error {
  constructor(public readonly name: string) {
    super(`environment variable ${name} is not set`);
    this.name = "MissingEnvError";
  }
}

/**
 * Reads the Groq key ring.
 *
 * `GROQ_API_KEYS` is a comma-separated list; `GROQ_API_KEY` remains supported
 * and is appended when it is not already in the list. The CLI is launched with
 * `bun --env-file=.env.local`, so this function does not parse `.env` files.
 */
export function getGroqApiKeys(): string[] {
  const keys = collectGroqApiKeys();
  if (keys.length === 0) {
    throw new MissingEnvError("GROQ_API_KEY or GROQ_API_KEYS");
  }
  return keys;
}

/** First configured key. Kept for callers that still want a single value. */
export function getGroqApiKey(): string {
  return getGroqApiKeys()[0]!;
}
