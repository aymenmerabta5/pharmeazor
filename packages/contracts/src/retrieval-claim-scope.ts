/**
 * Retrieval claim-scope vocabulary.
 *
 * What a source is allowed to make a claim about. A nomenclature or register
 * row states a registered name, strength and status. It does not state an
 * indication, a dose or a contraindication, so it cannot contradict a
 * leaflet on those topics even when both mention the same medicine.
 * Comparing them produced "conflicts" that were really two different kinds
 * of statement, so the scope is part of the conflict key.
 *
 * The application policy (`packages/services/src/retrieval/authority.ts`) and
 * the reasoning validators (`packages/modules/src/retrieval/reasoning/`) must
 * never carry two versions of this rule, so it lives here, in the one
 * dependency-free package both already import. Like the rest of this package,
 * this module is deliberately free of runtime dependencies: importing it must
 * never pull in `server-only` modules, a database driver, or a provider SDK.
 */

export type ClaimScope = "clinical" | "registration";

const SOURCE_CLAIM_SCOPE: Readonly<Record<string, ClaimScope>> = {
  ANPP_RCP: "clinical",
  ANPP_SITE: "clinical",
  BDPM_FR: "clinical",
  DAILYMED: "clinical",
  EMA: "clinical",
  SANTE_MSP: "registration",
  PHARMNET: "registration",
  PHARMNET_CATALOG: "registration",
};

/**
 * Section codes that are not claims: the catch-all bucket `other` and the
 * empty code. Two sources cannot disagree about them.
 */
export const NON_CLAIM_SECTIONS: ReadonlySet<string> = new Set(["", "other"]);

/** Unknown sources are treated as clinical so a new leaflet is not ignored. */
export function claimScopeForSource(sourceId: string): ClaimScope {
  return SOURCE_CLAIM_SCOPE[sourceId] ?? "clinical";
}
