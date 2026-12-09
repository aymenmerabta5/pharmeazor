import {
  buildAgentAnswerSpec,
  buildAgentSafetySpec,
  validateAgentAnswerSpec,
  type AgentAnswerSpecInput,
  type AgentEvidence,
  type AgentUiSpec,
} from "@repo/contracts";
import type { Spec } from "@json-render/core";
import { agentAnswerCatalog } from "./catalog";

/**
 * Build the answer spec and gate it twice before the renderer sees it.
 *
 * The semantic validator enforces the product rules (known chunk ids, ANSM
 * ranks, an absence notice before "not listed"); the catalog validator
 * enforces the closed block vocabulary and prop schemas. A spec that fails
 * either check is not rendered; the caller falls back to the validated prose.
 */
export function agentAnswerSpec(input: AgentAnswerSpecInput): Spec | null {
  const spec: AgentUiSpec | null = buildAgentAnswerSpec(input);
  if (!spec) return null;
  if (!validateAgentAnswerSpec(spec, input.evidence).ok) return null;
  const validated = agentAnswerCatalog.validate(spec);
  if (!validated.success || !validated.data) return null;
  return validated.data;
}

/**
 * The safety blocks alone, for the prose fallback.
 *
 * When the full spec is rejected, the warning, interaction and register blocks
 * must still reach the reader; they are validated on their own because they
 * carry no answer body to trip the bounds.
 */
export function agentSafetySpec(evidence: AgentEvidence | null): Spec | null {
  const spec: AgentUiSpec | null = buildAgentSafetySpec(evidence);
  if (!spec) return null;
  if (!validateAgentAnswerSpec(spec, evidence).ok) return null;
  const validated = agentAnswerCatalog.validate(spec);
  if (!validated.success || !validated.data) return null;
  return validated.data;
}
