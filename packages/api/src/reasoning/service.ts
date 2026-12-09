import "server-only";

import type { ReasoningVerdict } from "@repo/contracts";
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
import { GraphReasoningPatternError } from "../adapters/retrieval/graph-reasoning";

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

function isValidatedEvidenceBundle(
  value: ReasoningEvidenceBundle | ValidatedEvidenceBundle,
): value is ValidatedEvidenceBundle {
  return "declaredVerdict" in value;
}

function fallback(
  bundle: ReasoningEvidenceBundle | ValidatedEvidenceBundle,
  reason: ReasoningFallbackReason,
  invalid: {
    readonly citations?: readonly string[];
    readonly sourceUrls?: readonly string[];
    readonly relationships?: readonly string[];
  } = {},
  verdict?: ReasoningVerdict,
): ReasoningResult {
  return deterministicReasoningFallback({
    bundle: isValidatedEvidenceBundle(bundle) ? bundle : validateEvidenceBundle(bundle),
    reason,
    invalidCitations: invalid.citations,
    invalidSourceUrls: invalid.sourceUrls,
    invalidRelationships: invalid.relationships,
    ...(verdict === undefined ? {} : { verdict }),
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
      } catch (error) {
        // The path planner rejected the requested relationship type. That is a
        // policy answer ("this relationship is not allowed"), not an outage:
        // return the adopted verdict instead of a generic evidence failure.
        if (error instanceof GraphReasoningPatternError) {
          warn("reasoning relationship rejected by the allowlist");
          return fallback(
            unavailableBundle(
              input.question,
              "The requested relationship is outside the approved reasoning patterns.",
            ),
            "unsupported_relationship",
            {},
            "disallowed_relationship",
          );
        }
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

      const conclusion = bundle.conclusion ?? null;
      const deterministicVerdict = conclusion?.verdict ?? undefined;
      if (!conclusion && !hasVerifiedEvidence(bundle)) {
        return fallback(bundle, "no_verified_evidence");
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
          "invalid_conclusion_verdict",
          "inconsistent_conclusion",
          "conclusion_conflict_missing",
          "conclusion_conflict_mismatch",
          "unsafe_limitation",
        ].includes(entry.code),
      );
      if (fatalBundleBlocker) {
        return fallback(bundle, "evidence_unavailable", {}, "insufficient_evidence");
      }

      if (conclusion && (conclusion.abstained || conclusion.verdict === null)) {
        return fallback(bundle, "deterministic_abstention", {}, "insufficient_evidence");
      }
      if (conclusion?.verdict === "conflict" && bundle.conflicts.length === 0) {
        return fallback(bundle, "conclusion_unavailable", {}, "insufficient_evidence");
      }
      if (conclusion) {
        bundle = { ...bundle, verdict: conclusion.verdict ?? "insufficient_evidence" };
      }

      const requiresVerifiedEvidence =
        conclusion !== null &&
        (conclusion.verdict === "supported" || conclusion.verdict === "conflict");
      if (requiresVerifiedEvidence && !hasVerifiedEvidence(bundle)) {
        return fallback(bundle, "no_verified_evidence", {}, "insufficient_evidence");
      }
      if (!dependencies.model) {
        return fallback(bundle, "model_unavailable", {}, deterministicVerdict);
      }

      let prompt: ReturnType<typeof buildReasoningPrompt>;
      try {
        prompt = buildReasoningPrompt(bundle);
      } catch (error) {
        if (error instanceof PromptTooLargeError) {
          return fallback(bundle, "evidence_too_large", {}, deterministicVerdict);
        }
        return fallback(bundle, "evidence_unavailable", {}, deterministicVerdict);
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
          return fallback(bundle, "model_timeout", {}, deterministicVerdict);
        }
        return fallback(bundle, "model_failure", {}, deterministicVerdict);
      }

      let rawOutput: unknown;
      try {
        rawOutput = parseModelJson(completion.text);
      } catch {
        return fallback(bundle, "invalid_structure", {}, deterministicVerdict);
      }
      const parsed = parseReasoningModelOutput(rawOutput);
      if (!parsed.ok) {
        return fallback(bundle, "invalid_structure", {}, deterministicVerdict);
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
        return fallback(
          bundle,
          validated.reason,
          {
            citations: validated.invalidCitations,
            sourceUrls: validated.invalidSourceUrls,
            relationships: validated.invalidRelationships,
          },
          deterministicVerdict,
        );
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
