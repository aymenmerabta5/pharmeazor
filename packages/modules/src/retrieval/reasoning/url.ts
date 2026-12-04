/**
 * URL normalisation shared by evidence validation and model-output validation.
 *
 * A URL is accepted only when it is an absolute http(s) URL with no embedded
 * credentials and no fragment. Normalising both sides (allowed list and model
 * output) stops a trailing slash or a hostname case difference from being
 * treated as a different source, while still rejecting a lookalike host.
 */
export function canonicalHttpUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2_048) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  url.hash = "";
  const pathname = url.pathname === "/" ? "" : url.pathname.replace(/\/+$/u, "");
  return `${url.protocol}//${url.host.toLowerCase()}${pathname}${url.search}`;
}

export function canonicalHttpUrls(values: readonly string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const canonical = canonicalHttpUrl(value);
    if (!canonical || seen.has(canonical)) continue;
    seen.add(canonical);
    result.push(canonical);
  }
  return result;
}

export function urlIsAllowed(value: string, allowed: ReadonlySet<string>): boolean {
  const canonical = canonicalHttpUrl(value);
  return canonical !== null && allowed.has(canonical);
}

const URL_PATTERN = /https?:\/\/[^\s<>()"'`]+/giu;
const TRAILING_PUNCTUATION = /[.,;:!?]+$/u;

/** Extract http(s) URLs from prose, including URLs inside Markdown links. */
export function urlsInText(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    const value = match[0].replace(TRAILING_PUNCTUATION, "");
    if (value) found.push(value);
  }
  return found;
}
