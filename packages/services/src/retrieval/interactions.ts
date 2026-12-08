/**
 * The ANSM Thesaurus of drug interactions as a lookup surface.
 *
 * This is the deterministic counterpart of the SmPC interaction sections: the
 * Thesaurus states a pair and one of four constraint levels, while a leaflet
 * states prose. Both are needed. The Thesaurus is a *foreign institutional*
 * reference (authority level 3): it supplements the Algerian SmPC and never
 * replaces it, and the response always carries that boundary.
 *
 * The second rule is the safety rule from the project brief: an absent
 * interaction is never evidence of safety. `noListedInteraction` is therefore
 * reported together with `absenceNotice`, never as reassurance.
 */

import type { InteractionEntry, InteractionLookupInput, InteractionPage } from "./contracts";
import type { InteractionPort } from "./ports";

export const INTERACTION_DISCLAIMER =
  "ANSM Thesaurus of drug interactions (September 2023 edition): a foreign " +
  "institutional reference that supplements the Algerian SmPC and never replaces it. " +
  "Always check the Algerian product information for the registered product.";

export const INTERACTION_ABSENCE_NOTICE =
  "The Thesaurus lists no interaction for this pair. That is not evidence that the " +
  "combination is safe: the absence may reflect missing data, and the SmPC remains the " +
  "reference. Never present it as 'no risk'.";

export const INTERACTION_LIMITS = {
  maxQueryChars: 128,
  minQueryChars: 2,
  defaultLimit: 10,
  maxLimit: 25,
} as const;

export interface InteractionLookupRequest {
  readonly a: string;
  /** Omit to list every interaction involving `a`. */
  readonly b?: string;
  readonly limit?: number;
}

export interface InteractionLookupResult {
  readonly a: string;
  readonly b: string | null;
  readonly interactions: readonly InteractionEntry[];
  /** Rows matching the lookup, before the page limit. */
  readonly total: number;
  readonly truncated: boolean;
  /** True when the Thesaurus listed nothing for this lookup. */
  readonly noListedInteraction: boolean;
  readonly disclaimer: string;
  readonly absenceNotice: string;
}

export interface InteractionService {
  lookup(request: InteractionLookupRequest): Promise<InteractionLookupResult>;
}

export interface InteractionServiceDependencies {
  readonly interactions: InteractionPort;
  readonly warn?: (message: string, detail?: unknown) => void;
}

export interface InteractionErrorShape {
  readonly code: "INTERACTION_INVALID_REQUEST" | "INTERACTION_UNAVAILABLE";
  readonly message: string;
}

export class InteractionError extends Error implements InteractionErrorShape {
  readonly code: InteractionErrorShape["code"];

  constructor(code: InteractionErrorShape["code"], message: string) {
    super(message);
    this.name = "InteractionError";
    this.code = code;
  }
}

export function isInteractionError(value: unknown): value is InteractionError {
  return value instanceof InteractionError;
}

/**
 * Fold a name for matching: strip accents, uppercase, collapse whitespace.
 * The Thesaurus mixes accented and unaccented spellings (`IBUPROFÈNE` and
 * `ibuprofene`), and a lookup must not depend on which one the caller typed.
 */
export function foldInteractionText(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeName(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new InteractionError("INTERACTION_INVALID_REQUEST", `${field} must be a string`);
  }
  const collapsed = value.trim().replace(/\s+/g, " ");
  if (collapsed.length < INTERACTION_LIMITS.minQueryChars) {
    throw new InteractionError(
      "INTERACTION_INVALID_REQUEST",
      `${field} must be at least ${INTERACTION_LIMITS.minQueryChars} characters`,
    );
  }
  if (collapsed.length > INTERACTION_LIMITS.maxQueryChars) {
    throw new InteractionError(
      "INTERACTION_INVALID_REQUEST",
      `${field} must be at most ${INTERACTION_LIMITS.maxQueryChars} characters`,
    );
  }
  return foldInteractionText(collapsed);
}

function normalizeLimit(value: number | undefined): number {
  if (value === undefined) return INTERACTION_LIMITS.defaultLimit;
  if (!Number.isInteger(value) || value < 1 || value > INTERACTION_LIMITS.maxLimit) {
    throw new InteractionError(
      "INTERACTION_INVALID_REQUEST",
      `limit must be an integer between 1 and ${INTERACTION_LIMITS.maxLimit}`,
    );
  }
  return value;
}

export function normalizeInteractionRequest(
  request: InteractionLookupRequest,
): InteractionLookupInput {
  const aNorm = normalizeName(request.a, "a");
  const bNorm = request.b === undefined ? null : normalizeName(request.b, "b");
  if (bNorm !== null && bNorm === aNorm) {
    throw new InteractionError(
      "INTERACTION_INVALID_REQUEST",
      "a and b must name two different medicines",
    );
  }
  return { aNorm, bNorm, limit: normalizeLimit(request.limit) };
}

export function createInteractionService(
  dependencies: InteractionServiceDependencies,
): InteractionService {
  return {
    async lookup(request) {
      const input = normalizeInteractionRequest(request);
      let page: InteractionPage;
      try {
        page = await dependencies.interactions.lookupInteractions(input);
      } catch (cause) {
        if (isInteractionError(cause)) throw cause;
        dependencies.warn?.("Interaction lookup failed", cause);
        throw new InteractionError(
          "INTERACTION_UNAVAILABLE",
          "The interaction table is unavailable. Do not answer from memory.",
        );
      }
      return {
        a: input.aNorm,
        b: input.bNorm,
        interactions: page.entries,
        total: page.total,
        truncated: page.truncated,
        noListedInteraction: page.entries.length === 0,
        disclaimer: INTERACTION_DISCLAIMER,
        absenceNotice: INTERACTION_ABSENCE_NOTICE,
      };
    },
  };
}
