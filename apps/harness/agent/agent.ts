import { createGroq } from "@ai-sdk/groq";
import { defineAgent, type EveLanguageModel } from "eve";

import { requireGroqApiKey } from "./lib/groq.ts";

// Groq is a direct provider: the key stays server-side and the model is
// resolved in code instead of through the Vercel AI Gateway.
const groq = createGroq({
  apiKey: process.env.GROQ_API_KEY,
});

const groqModel = groq.languageModel("openai/gpt-oss-120b");

// The provider is created once, so the wrapper validates the key before the
// first call and then delegates to the same AI SDK model eve would have used.
const model: EveLanguageModel = {
  specificationVersion: groqModel.specificationVersion,
  provider: groqModel.provider,
  modelId: groqModel.modelId,
  doGenerate(options) {
    requireGroqApiKey();
    return groqModel.doGenerate(options);
  },
  doStream(options) {
    requireGroqApiKey();
    return groqModel.doStream(options);
  },
};

/**
 * Session budgets.
 *
 * The model window is 131,072 tokens, so 1,000,000 new input tokens is roughly
 * eight fully compacted windows: generous for a clinical conversation, small
 * enough that one session cannot run forever. 128,000 output tokens is about
 * one full window of generated text, and the cost cap is a backstop for
 * providers that report a price. eve has no per-turn step or tool-call cap in
 * its agent configuration, so these usage limits are the supported bound.
 */
const SESSION_INPUT_TOKEN_LIMIT = 1_000_000;
const SESSION_OUTPUT_TOKEN_LIMIT = 128_000;
const SESSION_COST_LIMIT_USD = 1;
/** A session idle for a day is finished; the next message starts a new one. */
const SESSION_IDLE_TIMEOUT_MS = 24 * 60 * 60 * 1_000;

/**
 * Read-only sandbox policy.
 *
 * The assistant answers from evidence; it has no reason to run shell commands
 * or rewrite sandbox files. eve exposes `bash`, `edit_file`, and `write_file`
 * by default, and a retrieved document is exactly the kind of untrusted input
 * that could try to talk the model into using them. The approval policy denies
 * those calls with a reason the model can report, and leaves every read-only
 * tool (corpus, register, Thesaurus, graph reasoning, document extraction)
 * untouched.
 *
 * The denial is deliberate rather than a prompt: the web and mobile clients do
 * not expose an approval response surface yet, so `user-approval` would park a
 * turn nobody can answer. When that surface ships, an authenticated operator
 * can be asked instead, without loosening the default.
 */
const MUTATING_SANDBOX_TOOLS = new Set(["bash", "edit_file", "write_file"]);

const READ_ONLY_DENIAL = {
  type: "denied",
  reason:
    "This assistant is read-only. Use extract_document to read an attached document; " +
    "do not run shell commands or modify sandbox files.",
} as const;

export default defineAgent({
  model,
  approval: ({ toolName, toolAnnotations }) => {
    if (MUTATING_SANDBOX_TOOLS.has(toolName)) return READ_ONLY_DENIAL;
    if (toolAnnotations?.destructiveHint === true) return READ_ONLY_DENIAL;
    return undefined;
  },
  // AI Gateway has no metadata for a direct provider model, so eve needs the
  // window to decide when to compact. Groq reports 131,072 tokens for
  // openai/gpt-oss-120b.
  modelContextWindowTokens: 131_072,
  modelOptions: {
    providerOptions: {
      // gpt-oss always reasons, and Groq picks the reasoning format per
      // request unless it is pinned. `parsed` keeps the reasoning in its own
      // field so the transcript can show it as a separate part; `raw` would
      // inline the channel markers in the answer text.
      groq: { reasoningFormat: "parsed" },
    },
  },
  limits: {
    sessionTimeoutMs: SESSION_IDLE_TIMEOUT_MS,
    sessionUsage: ({ window }) =>
      window.inputTokens - window.cacheReadTokens >= SESSION_INPUT_TOKEN_LIMIT ||
      window.outputTokens >= SESSION_OUTPUT_TOKEN_LIMIT ||
      (window.costUsd ?? 0) >= SESSION_COST_LIMIT_USD,
  },
});
