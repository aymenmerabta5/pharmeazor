import { defineAgent } from "eve";

import {
  agentModelOptions,
  createAgentModel,
  resolveAgentModelConfig,
} from "./lib/model-provider.ts";

// Direct providers keep the key server-side and are resolved in code instead
// of through the Vercel AI Gateway. `AGENT_MODEL_PROVIDER` selects Groq or
// OpenRouter; both are ordinary AI SDK models behind the same Eve wrapper.
const modelConfig = resolveAgentModelConfig();
const model = createAgentModel(modelConfig);
const modelOptions = agentModelOptions(modelConfig);

/**
 * Authored tool inventory.
 *
 * eve registers tools from the filesystem, not from a list in this file: every
 * module under `agent/tools/` becomes a model tool named after its file. The
 * inventory is kept here so the agent's surface is reviewable in one place.
 *
 *   search_medical_corpus         hybrid clinical-corpus retrieval
 *   lookup_algerian_registry      deterministic register rows
 *   find_equivalent_products      register equivalence groups (substance + dosage + form)
 *   check_interaction             ANSM Thesaurus interaction levels
 *   review_prescription           bounded fictional-prescription intake + pairwise Thesaurus review
 *   calculate_dose                exact weight-based dose arithmetic
 *   patient_precautions           bounded profile-relevant passages with citations
 *   counseling_sheet              extractive patient sheet with a nothing-added check
 *   reason_with_verified_evidence validated graph reasoning
 *   extract_document              sandbox document extraction
 *
 * Ten authored tools stay well below the point where the tool list needs
 * deferring, and every one is read-only, so the approval policy below only has
 * to deny the sandbox mutators.
 */

/**
 * Session budgets.
 *
 * The model window is provider-dependent (200,000 on the OpenRouter default,
 * 131,072 on Groq, overridable through AGENT_MODEL_CONTEXT_WINDOW), so
 * 1,000,000 new input tokens is roughly five to eight fully compacted windows:
 * generous for a clinical conversation, small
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
  // Eve has no model metadata for a direct SDK provider, so the configured
  // window decides when to compact. The default comes from the selected
  // provider; `AGENT_MODEL_CONTEXT_WINDOW` overrides it.
  modelContextWindowTokens: modelConfig.contextWindowTokens,
  // Groq needs its reasoning channel pinned; OpenRouter must not receive a
  // Groq-namespaced option object.
  ...(modelOptions ? { modelOptions } : {}),
  limits: {
    sessionTimeoutMs: SESSION_IDLE_TIMEOUT_MS,
    sessionUsage: ({ window }) =>
      window.inputTokens - window.cacheReadTokens >= SESSION_INPUT_TOKEN_LIMIT ||
      window.outputTokens >= SESSION_OUTPUT_TOKEN_LIMIT ||
      (window.costUsd ?? 0) >= SESSION_COST_LIMIT_USD,
  },
});
