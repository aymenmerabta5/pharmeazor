import "server-only";

/**
 * Estimated inference pricing, in US dollars per million tokens.
 *
 * Groq bills through the console and does not expose a public account-usage
 * API, so the application meters each call itself. These defaults are the
 * published `openai/gpt-oss-120b` rates at the time this integration was
 * written; an operator can override them without a deploy when Groq changes
 * pricing. They are estimates, never invoice-grade totals.
 */
export interface AiModelPrice {
  readonly provider: string;
  readonly model: string;
  readonly inputUsdPerMillion: number;
  readonly cachedInputUsdPerMillion: number;
  readonly outputUsdPerMillion: number;
}

function priceFromEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

const KNOWN_PRICES: readonly AiModelPrice[] = [
  {
    provider: "groq",
    model: "openai/gpt-oss-120b",
    inputUsdPerMillion: priceFromEnv("GROQ_GPT_OSS_120B_INPUT_USD_PER_MILLION", 0.15),
    cachedInputUsdPerMillion: priceFromEnv("GROQ_GPT_OSS_120B_CACHED_INPUT_USD_PER_MILLION", 0.1),
    outputUsdPerMillion: priceFromEnv("GROQ_GPT_OSS_120B_OUTPUT_USD_PER_MILLION", 0.75),
  },
];

export interface AiTokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens: number;
}

export function aiModelPrice(provider: string, model: string): AiModelPrice | null {
  return KNOWN_PRICES.find((price) => price.provider === provider && price.model === model) ?? null;
}

/**
 * Estimate one model call's cost.
 *
 * `inputTokens` is the full prompt count and `cachedInputTokens` is a subset of
 * it, so the uncached share is charged at the full input rate and the cached
 * share at the cache-read rate. An unpriced model contributes zero and stays
 * visible in the model breakdown.
 */
export function estimateAiCostUsd(usage: AiTokenUsage, price: AiModelPrice): number {
  const cached = Math.min(Math.max(0, usage.cachedInputTokens), Math.max(0, usage.inputTokens));
  const uncached = Math.max(0, usage.inputTokens - cached);
  return (
    (uncached / 1_000_000) * price.inputUsdPerMillion +
    (cached / 1_000_000) * price.cachedInputUsdPerMillion +
    (Math.max(0, usage.outputTokens) / 1_000_000) * price.outputUsdPerMillion
  );
}
