/**
 * Groq API key ring.
 *
 * `GROQ_API_KEYS` holds a comma-separated list. `GROQ_API_KEY` is still read
 * so existing `.env.local` files keep working, and both sources are merged
 * without duplicates. Order is preserved: the first key is the one a
 * single-key setup would use.
 *
 * A key is never logged or written to a run artifact. Only counts are
 * reported.
 */

export const GROQ_API_KEYS_VARIABLE = "GROQ_API_KEYS";
export const GROQ_API_KEY_VARIABLE = "GROQ_API_KEY";

function normalizeKey(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;

  // Tolerate a quoted value, because `.env` files sometimes carry one.
  const unquoted = trimmed.replace(/^["']|["']$/g, "").trim();
  if (unquoted.length === 0) return null;

  // `.env.example` ships a placeholder; it must never be sent as a credential.
  if (/^REPLACE_WITH/i.test(unquoted)) return null;

  return unquoted;
}

/** Parse one comma-separated value into an ordered, duplicate-free key list. */
export function parseGroqApiKeys(raw: string | undefined | null): string[] {
  if (!raw) return [];

  const seen = new Set<string>();
  const keys: string[] = [];
  for (const part of raw.split(",")) {
    const key = normalizeKey(part);
    if (key === null || seen.has(key)) continue;
    seen.add(key);
    keys.push(key);
  }
  return keys;
}

/**
 * Merge the ring variable with the legacy single-key variable.
 *
 * `GROQ_API_KEYS` comes first so an operator can put the keys they want used
 * first there; `GROQ_API_KEY` is appended when it is not already present.
 */
export function collectGroqApiKeys(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string[] {
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const candidate of [
    ...parseGroqApiKeys(env.GROQ_API_KEYS),
    ...parseGroqApiKeys(env.GROQ_API_KEY),
  ]) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    keys.push(candidate);
  }
  return keys;
}
