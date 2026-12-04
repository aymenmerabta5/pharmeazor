import "server-only";

import {
  GRAPH_SCHEMA_VERSION,
  PromptTooLargeError,
  buildReasoningPrompt,
  deterministicReasoningFallback,
  hasVerifiedEvidence,
  parseModelJson,
  parseReasoningModelOutput,
  validateEvidenceBundle,
  validateReasoningOutput,
  type ReasoningEvidenceBundle,
  type ReasoningEvidencePort,
  type ReasoningEvidenceRequest,
  type ReasoningFallbackReason,
  type ReasoningResult,
  type ValidatedEvidenceBundle,
} from "@repo/modules/retrieval";

import {
  GroqReasoningError,
  type ReasoningModelPort,
  type ReasoningModelResponse,
} from "../adapters/reasoning/groq";

/**
 * Reasoning application service.
 *
 * The service is non-streaming by construction: it loads a trusted evidence
 * bundle, validates every item, asks the model for one complete JSON object,
 * validates the answer semantically, and only then returns a result. Every
 * failure path returns the deterministic evidence summary, never model prose.
 */

export interface ReasoningServiceDependencies {
  readonly evidence: ReasoningEvidencePort | null;
  readonly model: ReasoningModelPort | null;
  readonly warn?: (message: string) => void;
  readonly timeoutMs?: number;
}

export interface ReasoningService {
  answer(input: ReasoningEvidenceRequest): Promise<ReasoningResult>;
}

const DEFAULT_TIMEOUT_MS = 20_000;

function unavailableBundle(question: string, limitation: string): ReasoningEvidenceBundle {
  return {
    bundleId: "bundle:unavailable",
    question,
    verdict: "insufficient_evidence",
    schemaVersion: GRAPH_SCHEMA_VERSION,
    buildId: null,
    artifactSha256: null,
    facts: [],
    textEvidence: [],
    claims: [],
    allowedSourceUrls: [],
    limitations: [limitation],
    truncated: false,
  };
}

function fallback(
  bundle: ReasoningEvidenceBundle,
  reason: ReasoningFallbackReason,
  invalid: {
    readonly citations?: readonly string[];
    readonly sourceUrls?: readonly string[];
    readonly relationships?: readonly string[];
  } = {},
): ReasoningResult {
  return deterministicReasoningFallback({
    bundle: validateEvidenceBundle(bundle),
    reason,
    invalidCitations: invalid.citations,
    invalidSourceUrls: invalid.sourceUrls,
    invalidRelationships: invalid.relationships,
  });
}

export function createReasoningService(
  dependencies: ReasoningServiceDependencies,
): ReasoningService {
  const warn = dependencies.warn ?? (() => undefined);
  const timeoutMs = dependencies.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    async answer(input: ReasoningEvidenceRequest): Promise<ReasoningResult> {
      if (!dependencies.evidence) {
        warn("reasoning evidence port is not configured");
        return fallback(
          unavailableBundle(input.question, "The knowledge graph is not configured."),
          "graph_unavailable",
        );
      }
      let rawBundle: ReasoningEvidenceBundle;
      try {
        rawBundle = await dependencies.evidence.loadBundle(input);
      } catch {
        warn("reasoning evidence load failed");
        return fallback(
          unavailableBundle(input.question, "The verified evidence bundle could not be loaded."),
          "evidence_unavailable",
        );
      }

      let bundle: ValidatedEvidenceBundle;
      try {
        bundle = validateEvidenceBundle(rawBundle);
      } catch {
        warn("reasoning evidence validation failed");
        return fallback(
          unavailableBundle(input.question, "The evidence bundle was structurally invalid."),
          "evidence_unavailable",
        );
      }

      if (!hasVerifiedEvidence(bundle)) {
        return deterministicReasoningFallback({ bundle, reason: "no_verified_evidence" });
      }
      const fatalBundleBlocker = bundle.blockers.some((entry) =>
        [
          "bundle_schema_mismatch",
          "missing_bundle_id",
          "missing_build_id",
          "missing_question",
          "invalid_artifact_sha",
          "invalid_allowed_source_url",
          "invalid_verdict",
          "unsafe_limitation",
        ].includes(entry.code),
      );
      if (fatalBundleBlocker) {
        return deterministicReasoningFallback({ bundle, reason: "evidence_unavailable" });
      }
      if (!dependencies.model) {
        return deterministicReasoningFallback({ bundle, reason: "model_unavailable" });
      }

      let prompt: ReturnType<typeof buildReasoningPrompt>;
      try {
        prompt = buildReasoningPrompt(bundle);
      } catch (error) {
        if (error instanceof PromptTooLargeError) {
          return deterministicReasoningFallback({ bundle, reason: "evidence_too_large" });
        }
        return deterministicReasoningFallback({ bundle, reason: "evidence_unavailable" });
      }

      let completion: ReasoningModelResponse;
      try {
        completion = await dependencies.model.complete({
          system: prompt.system,
          user: prompt.user,
          timeoutMs,
        });
      } catch (error) {
        if (error instanceof GroqReasoningError && error.code === "timeout") {
          return deterministicReasoningFallback({ bundle, reason: "model_timeout" });
        }
        return deterministicReasoningFallback({ bundle, reason: "model_failure" });
      }

      let rawOutput: unknown;
      try {
        rawOutput = parseModelJson(completion.text);
      } catch {
        return deterministicReasoningFallback({ bundle, reason: "invalid_structure" });
      }
      const parsed = parseReasoningModelOutput(rawOutput);
      if (!parsed.ok) {
        return deterministicReasoningFallback({ bundle, reason: "invalid_structure" });
      }

      const validated = (() => {
        try {
          return validateReasoningOutput(parsed.output, bundle);
        } catch {
          return {
            ok: false as const,
            reason: "invalid_structure" as const,
            message: "The model answer could not be validated.",
            invalidCitations: [],
            invalidSourceUrls: [],
            invalidRelationships: [],
          };
        }
      })();
      if (!validated.ok) {
        return deterministicReasoningFallback({
          bundle,
          reason: validated.reason,
          invalidCitations: validated.invalidCitations,
          invalidSourceUrls: validated.invalidSourceUrls,
          invalidRelationships: validated.invalidRelationships,
        });
      }
      if (prompt.truncated && !validated.result.truncated) {
        return {
          ...validated.result,
          truncated: true,
          limitations: [
            ...validated.result.limitations,
            "The reasoning prompt truncated verified evidence.",
          ].slice(0, 30),
        };
      }
      return validated.result;
    },
  };
}
