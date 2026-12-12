import { z } from "zod";

const redisUrlSchema = z
  .string()
  .max(2_048)
  .url()
  .refine(
    (value) => value === value.trim() && !value.startsWith("REPLACE_WITH"),
    "UPSTASH_REDIS_REST_URL must be configured without surrounding whitespace",
  );

const redisTokenSchema = z
  .string()
  .min(1)
  .max(4_096)
  .regex(/^[\x21-\x7e]+$/)
  .refine(
    (value) => !value.startsWith("REPLACE_WITH"),
    "UPSTASH_REDIS_REST_TOKEN must be configured",
  );

/**
 * Local development can fall back to the in-process rate-limit bucket when
 * Upstash is unset. Production still fails closed for Redis.
 */
function optionalOutsideProduction<Schema extends z.ZodType>(schema: Schema) {
  if (process.env.NODE_ENV === "production") return schema;
  return z.preprocess(
    (value) =>
      typeof value === "string" &&
      (value.trim().length === 0 || value.trim().startsWith("REPLACE_WITH"))
        ? undefined
        : value,
    schema.optional(),
  );
}

export const serverSchema = {
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  APP_NAME: z.string().min(1).default("GhostInit App"),
  SITE_URL: z.string().url().default("http://localhost:3000"),
  DATABASE_URL: z.string().min(1).optional(),
  POSTGRES_USER: z.string().min(1).default("postgres"),
  POSTGRES_PASSWORD: z.string().min(1),
  POSTGRES_HOST: z.string().min(1).default("localhost"),
  POSTGRES_PORT: z.string().regex(/^\d+$/).default("5432"),
  POSTGRES_DB: z.string().min(1).default("ghostinit"),
  DATABASE_SSL: z.enum(["true", "false"]).default("false"),
  DATABASE_SSL_CA: z.string().optional(),
  DATABASE_POOL_SIZE: z
    .string()
    .regex(/^\d+$/)
    .default("20")
    .transform((value) => Number.parseInt(value, 10)),
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.string().url(),
  // Native passkey origins (comma-separated `android:apk-key-hash:<hash>` /
  // iOS origins) admitted by the passkey plugin's `origin` allowlist.
  // Operator must supply the real Android signing-certificate SHA-256 hash;
  // unset keeps the plugin default (baseURL origin only, web ceremonies).
  PASSKEY_NATIVE_ORIGINS: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  // Comma-separated Android signing-certificate SHA-256 fingerprints served
  // at `/.well-known/assetlinks.json`. Operator must supply real values.
  PASSKEY_ANDROID_SHA256_FINGERPRINTS: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  // `<Apple Team ID>.<bundle identifier>` served at
  // `/.well-known/apple-app-site-association` (`webcredentials`). Operator
  // must supply the real Team ID + app id for the shipped iOS build.
  PASSKEY_IOS_APP_ID: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  TURNSTILE_SECRET_KEY: z.string().min(1).default("REPLACE_WITH_TURNSTILE_SECRET_KEY"),
  GOOGLE_CLIENT_ID: z.string().min(1).default("REPLACE_WITH_GOOGLE_CLIENT_ID"),
  GOOGLE_CLIENT_SECRET: z.string().min(1).default("REPLACE_WITH_GOOGLE_CLIENT_SECRET"),
  GITHUB_CLIENT_ID: z.string().min(1).default("REPLACE_WITH_GITHUB_CLIENT_ID"),
  GITHUB_CLIENT_SECRET: z.string().min(1).default("REPLACE_WITH_GITHUB_CLIENT_SECRET"),
  APPLE_CLIENT_ID: z.string().min(1).default("REPLACE_WITH_APPLE_CLIENT_ID"),
  APPLE_CLIENT_SECRET: z.string().min(1).default("REPLACE_WITH_APPLE_CLIENT_SECRET"),
  TRUSTED_PROXY: z.enum(["true", "false"]).default("false"),
  ANALYTICS_DISABLED: z.enum(["true", "false"]).default("false"),
  RESEND_API_KEY: z.string().min(1).default("REPLACE_WITH_RESEND_API_KEY"),
  EMAIL_FROM: z.string().min(1).default("noreply@example.com"),
  EMAIL_FROM_NAME: z.string().min(1).optional(),
  STRIPE_SECRET_KEY: z.string().min(1).default("REPLACE_WITH_STRIPE_SECRET_KEY"),
  STRIPE_WEBHOOK_SECRET: z.string().min(1).default("REPLACE_WITH_STRIPE_WEBHOOK_SECRET"),
  BILLING_STRIPE_PRO_PRICE_ID: z.string().min(1).default("REPLACE_WITH_STRIPE_PRO_PRICE_ID"),
  CHARGILY_API_KEY: z.string().min(1).default("REPLACE_WITH_CHARGILY_API_KEY"),
  CHARGILY_SECRET_KEY: z.string().min(1).default("REPLACE_WITH_CHARGILY_SECRET_KEY"),
  CHARGILY_MODE: z.enum(["test", "live"]).default("test"),
  BILLING_CHARGILY_PRO_PRICE_ID: z.string().min(1).default("REPLACE_WITH_CHARGILY_PRO_PRICE_ID"),
  POSTHOG_HOST: z.string().min(1).optional().default("https://us.i.posthog.com"),
  POSTHOG_API_KEY: z.string().min(1).optional().default("REPLACE_WITH_POSTHOG_KEY"),
  FEATURE_FLAG_TIMEOUT_MS: z.coerce.number().int().min(100).max(30000).default(2500),
  AI_GATEWAY_API_KEY: z.string().min(1).default("REPLACE_WITH_AI_GATEWAY_API_KEY"),
  GROQ_API_KEY: z.string().min(1).default("REPLACE_WITH_GROQ_API_KEY"),
  AGENT_MODEL_PROVIDER: z.enum(["groq", "openrouter"]).default("openrouter"),
  // Per-provider allowlist (enforced in apps/harness/agent/lib/model-provider.ts):
  // groq -> openai/gpt-oss-120b; openrouter -> google/gemma-4-31b-it:free
  // (default) or nvidia/nemotron-3.5-super-vl:free. Unset uses the provider default.
  // Sync obligation: keep pinned model ids in parity across every allowlist site; guarded by apps/harness/tests/model-allowlist-parity.test.ts.
  AGENT_MODEL_ID: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z
      .string()
      .min(1)
      .refine(
        (value) =>
          value === "openai/gpt-oss-120b" ||
          value === "google/gemma-4-31b-it:free" ||
          value === "nvidia/nemotron-3.5-super-vl:free",
        "AGENT_MODEL_ID must be allowlisted for the selected AGENT_MODEL_PROVIDER: openai/gpt-oss-120b (groq), google/gemma-4-31b-it:free or nvidia/nemotron-3.5-super-vl:free (openrouter)",
      )
      .optional(),
  ),
  AGENT_MODEL_CONTEXT_WINDOW: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce.number().int().positive().optional(),
  ),
  OPENROUTER_API_KEY: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  OPENROUTER_BASE_URL: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().url().optional(),
  ),
  OPENROUTER_APP_TITLE: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  OPENROUTER_HTTP_REFERER: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().url().optional(),
  ),
  EVE_INTERNAL_AUTH_SECRET: z.string().min(32),
  EVE_NEXT_PRODUCTION_ORIGIN: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().url().optional(),
  ),
  EVE_NEXT_PRODUCTION_PORT: z.coerce.number().int().min(1).max(65535).default(4274),
  UPSTASH_REDIS_REST_URL: optionalOutsideProduction(redisUrlSchema),
  UPSTASH_REDIS_REST_TOKEN: optionalOutsideProduction(redisTokenSchema),
  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  STORAGE_BUCKET: z.string().min(1).default("REPLACE_WITH_STORAGE_BUCKET"),
  S3_REGION: z.string().min(1).default("us-east-1"),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  S3_ENDPOINT: z.union([z.string().url(), z.literal("")]).optional(),
  S3_PUBLIC_URL: z.union([z.string().url(), z.literal("")]).optional(),
  UPLOADS_DIR: z.string().min(1).default("./data/uploads"),
  SOURCE_CORPUS_RAW_ROOT: z.string().min(1).optional(),
  // Operator assertion of the served embedding snapshot's revision. The
  // embedding server reports none, so an empty value means unasserted and the
  // indexer fails closed rather than mixing embedding spaces.
  RETRIEVAL_EMBEDDING_REVISION: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
} as const;
