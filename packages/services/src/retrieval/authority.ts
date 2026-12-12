/**
 * Source-authority policy.
 *
 * `authorityLevel` is a property of the source, not of the chunk text. It is
 * stored once in `retrieval_documents` / `retrieval_chunks` and returned with
 * every retrieved passage. It is deliberately *not* part of the embedded text:
 * a constant header per source would bias every vector toward that source and
 * would force a full re-embed whenever the policy changes.
 *
 * Lower wins. The per-source assignment lives in the collection lab's
 * `config.yaml` (canonical); `data/metadata/sources.csv` is its derived cache.
 * This module owns only what each level means and how conflicting passages are
 * resolved.
 *
 * The claim-scope vocabulary (`ClaimScope`, `claimScopeForSource`,
 * `NON_CLAIM_SECTIONS`) is defined once in `@repo/contracts`
 * (`retrieval-claim-scope.ts`) so the reasoning validators in
 * `@repo/modules` apply the same rule without importing this server-only
 * service. It is re-exported here so this package's public surface is
 * unchanged.
 */

import {
  NON_CLAIM_SECTIONS,
  RETRIEVAL_CONFLICT_TYPES,
  claimScopeForSource,
  isRetrievalConflictType,
  type ClaimScope,
  type RetrievalConflictType,
} from "@repo/contracts";

import { tokenizeForLexical } from "./tokenize";

export { claimScopeForSource, type ClaimScope };

export interface AuthorityDescriptor {
  readonly level: number;
  readonly label: string;
  readonly official: boolean;
  readonly description: string;
}

const DESCRIPTORS: Readonly<Record<number, AuthorityDescriptor>> = {
  1: {
    level: 1,
    label: "Algerian official sources — ANPP and Ministry of Health",
    official: true,
    description:
      "Official Algerian SmPC or package leaflet published by the ANPP, and the official nomenclature published by the Ministry of Health. Highest priority.",
  },
  2: {
    level: 2,
    label: "Reserved authority level",
    official: false,
    description:
      "No current source is assigned level 2. Official Algerian sources are level 1 and non-official Algerian professional sources are level 4; the level stays defined so stored rows from before the alignment keep a stable meaning.",
  },
  3: {
    level: 3,
    label: "Foreign institutional reference",
    official: false,
    description:
      "Foreign regulator or public database (BDPM/ANSM France, DailyMed US, EMA EU). Authoritative in its own jurisdiction, not for Algeria.",
  },
  4: {
    level: 4,
    label: "Secondary / non-official",
    official: false,
    description: "Algerian professional or secondary source. Never overrides an official source.",
  },
};

const UNKNOWN: AuthorityDescriptor = {
  level: 99,
  label: "Unknown authority",
  official: false,
  description: "The source has no registered authority level. Treat it as secondary.",
};

export function authorityDescriptor(level: number): AuthorityDescriptor {
  return DESCRIPTORS[level] ?? UNKNOWN;
}

export function authorityLabel(level: number): string {
  return authorityDescriptor(level).label;
}

export function isOfficialAuthority(level: number): boolean {
  return authorityDescriptor(level).official;
}

/** Lower level wins. Negative when `left` outranks `right`. */
export function compareAuthority(left: number, right: number): number {
  return left - right;
}

/**
 * Prompt-ready precedence. Keep this identical in the tool description and the
 * agent instructions; the model must never see two versions of the rule.
 */
export const AUTHORITY_PRECEDENCE =
  "Source authority, lower wins: 1 = ANPP SmPC/leaflet and Ministry of Health nomenclature " +
  "(official Algerian); 2 = reserved (no current source); 3 = foreign institutional reference " +
  "(BDPM/ANSM France, DailyMed US, EMA EU); 4 = Algerian professional / secondary " +
  "(Pharm'Net catalogue and other non-official sources). " +
  "When two passages disagree on the same medicine and section, follow the lower number, " +
  "cite the source you followed, and state the discrepancy. Never let a level 3 or 4 " +
  "source override a level 1 source.";

export interface AuthorityOverlapInput {
  readonly chunkId: string;
  readonly medicineIds: readonly string[];
  /** Every section the chunk covers; packed chunks cover more than one. */
  readonly sectionCodes: readonly string[];
  readonly sourceId: string;
  readonly sourceName: string;
  readonly authorityLevel: number;
  /** Chunk body, used only for deterministic numeric evidence. */
  readonly content?: string;
  /** Regulator publication date, used only to classify a currency conflict. */
  readonly publicationDate?: string | null;
}

export interface AuthorityOverlapEntry {
  readonly chunkId: string;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly authorityLevel: number;
  readonly authorityLabel: string;
  readonly claimScope: ClaimScope;
}

/**
 * What kind of disagreement two passages have.
 *
 * The taxonomy is applied before any resolution so the model is not the one
 * deciding why sources disagree. A reader can then see which rule decided the
 * answer: an older official label against a newer foreign one is a currency
 * conflict, not a proof that the official source is wrong.
 */
export const CONFLICT_TYPES = RETRIEVAL_CONFLICT_TYPES;

export type ConflictType = RetrievalConflictType;

export function isConflictType(value: unknown): value is ConflictType {
  return isRetrievalConflictType(value);
}

/**
 * Words that make a sentence a recommendation rather than a fact. Two passages
 * that recommend different things differ in clinical opinion, not in wording,
 * and the engine must not present one as a factual correction of the other.
 */
const RECOMMENDATION_LANGUAGE =
  /(?<![\p{L}\p{N}])(?:recommend(?:ed|s|ation)?|first[- ]line|preferred|prefer(?:red|s|able)?|routine|recommand(?:é|ée|és|ées|e|er)?|premi[èe]re\s+intention|pr[ée]f[ée]r(?:é|ée|és|ées|er|able|ence)?|يوصى|يوصي|يفضل|المفضل)(?![\p{L}\p{N}])/iu;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function contentTokens(text: string | undefined): Set<string> {
  return new Set(tokenizeForLexical(text ?? ""));
}

/** Jaccard overlap of two token sets; 0 when either side is empty. */
function similarity(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / (left.size + right.size - shared);
}

function knownDate(value: string | null | undefined): number | null {
  if (typeof value !== "string" || !ISO_DATE.test(value.slice(0, 10))) return null;
  const parsed = Date.parse(value.slice(0, 10));
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Classify why two passages of one medicine section disagree.
 *
 * The rules are ordered and deterministic:
 *
 * 1. `numeric` — at least one comparable number appears on one side only. The
 *    disagreement is measured, not inferred from wording.
 * 2. `complementary` — the passages share most of their vocabulary, so they
 *    cover different aspects or one elaborates the other; nothing contradicts.
 * 3. `opinion` — both sides carry recommendation language. Two different
 *    recommendations are a difference of clinical judgement.
 * 4. `freshness` — both dates are known, they differ, and the preferred
 *    (higher-authority) passage is not the newest. Authority and currency point
 *    in different directions, which is exactly the case a reader must see.
 * 5. `authority` — the remaining case: same claim, different wording, and the
 *    precedence rule decides.
 */
export function classifyConflict(input: {
  readonly entries: readonly AuthorityOverlapInput[];
  readonly preferred: AuthorityOverlapInput;
  readonly numericDivergence: readonly string[];
}): ConflictType {
  if (input.numericDivergence.length > 0) return "numeric";

  const entries = input.entries;
  if (entries.length < 2) return "authority";

  const preferredTokens = contentTokens(input.preferred.content);
  let highestSimilarity = 0;
  for (const entry of entries) {
    if (entry.chunkId === input.preferred.chunkId) continue;
    highestSimilarity = Math.max(
      highestSimilarity,
      similarity(preferredTokens, contentTokens(entry.content)),
    );
  }
  if (highestSimilarity >= 0.5) return "complementary";

  const recommending = entries.filter((entry) =>
    RECOMMENDATION_LANGUAGE.test(entry.content ?? ""),
  ).length;
  if (recommending >= 2) return "opinion";

  const preferredDate = knownDate(input.preferred.publicationDate);
  const dates = entries
    .map((entry) => knownDate(entry.publicationDate))
    .filter((date): date is number => date !== null);
  if (preferredDate !== null && dates.length >= 2) {
    const newest = Math.max(...dates);
    if (preferredDate < newest) return "freshness";
  }

  return "authority";
}

export interface AuthorityOverlap {
  /** Every medicine the conflicting passages share. */
  readonly medicineIds: readonly string[];
  /** Every section the conflicting passages share. */
  readonly sectionCodes: readonly string[];
  readonly claimScope: ClaimScope;
  readonly entries: readonly AuthorityOverlapEntry[];
  /**
   * The chunk the precedence rule prefers: the sole chunk at the lowest
   * authority level. `null` when that lowest level is shared by chunks from
   * different sources (`sameLevelTie`) — precedence cannot rank equals, so
   * no chunk is preferred and every tied chunk is reported.
   */
  readonly preferredChunkId: string | null;
  /** True when the lowest level is tied across different sources. */
  readonly sameLevelTie: boolean;
  /** Chunk ids sharing the lowest level in a tie; empty when there is none. */
  readonly tiedChunkIds: readonly string[];
  readonly preferredAuthorityLevel: number;
  /** Difference between the lowest and highest authority level in the group. */
  readonly authorityGap: number;
  /**
   * Canonical numbers (`500 mg`, `2 fois`) that appear on one side and not the
   * other. Compatible units are normalised before comparison (g/mg/mcg and
   * l/ml/cl share a family base, so `1 g` agrees with `1000 mg` and diverges
   * from `500 mg`); each reported token keeps the unit its passage used.
   * Unknown or incompatible units are only compared within the same unit
   * string. Empty with `numbersCompared` true means the passages agree on
   * every comparable number; empty with it false means no comparison was
   * possible or the scope is a register list.
   */
  readonly numericDivergence: readonly string[];
  /** True when at least two clinical passages carried comparable numbers. */
  readonly numbersCompared: boolean;
  /** Why the passages disagree, decided before the precedence rule is applied. */
  readonly conflictType: ConflictType;
}

/**
 * Default number of overlap hints returned.
 *
 * The hint list is prompt context, so it stays short by policy. The limit is a
 * documented input of {@link findAuthorityOverlaps}, not a hidden slice: a
 * caller that needs every group passes `limit: null`, and one that needs a
 * different budget passes its own number.
 */
export const AUTHORITY_OVERLAP_DEFAULT_LIMIT = 8;

export interface AuthorityOverlapOptions {
  /**
   * Maximum number of ordered overlaps to return. `null` (or `Infinity`)
   * returns every overlap. A finite budget is floored and never negative;
   * `NaN` is not a budget and falls back to the default. Defaults to
   * {@link AUTHORITY_OVERLAP_DEFAULT_LIMIT}.
   */
  readonly limit?: number | null;
}

/** What a limit did: the returned groups, the real total, and whether it cut. */
export interface AuthorityOverlapReport {
  readonly overlaps: readonly AuthorityOverlap[];
  /** Groups that existed before the limit. */
  readonly total: number;
  /** True when `overlaps.length < total`. */
  readonly truncated: boolean;
  /** The resolved budget; null means unbounded. */
  readonly limit: number | null;
}

/** The one place a caller's budget becomes a policy: documented, never silent. */
export function resolveAuthorityOverlapLimit(limit: number | null | undefined): number | null {
  if (limit === undefined) return AUTHORITY_OVERLAP_DEFAULT_LIMIT;
  if (limit === null || limit === Number.POSITIVE_INFINITY) return null;
  if (!Number.isFinite(limit)) return AUTHORITY_OVERLAP_DEFAULT_LIMIT;
  return Math.max(0, Math.floor(limit));
}

const NUMBER_UNIT =
  /(\d+(?:[.,]\d+)?)\s*(mg|g|µg|mcg|ml|cl|l|%|heures?|jours?|semaines?|mois|fois|ans?|années?)/gi;

const UNIT_ALIASES: Readonly<Record<string, string>> = {
  heure: "h",
  heures: "h",
  jour: "j",
  jours: "j",
  semaine: "sem",
  semaines: "sem",
  an: "an",
  ans: "an",
  année: "an",
  années: "an",
  mcg: "µg",
};

function canonicalNumber(value: string, unit: string): string {
  const numeric = Number(value.replace(",", "."));
  const text = Number.isFinite(numeric) ? String(numeric) : value.replace(",", ".");
  const lower = unit.toLowerCase();
  return `${text} ${UNIT_ALIASES[lower] ?? lower}`;
}

/** Canonical `value unit` tokens; unitless counts are ignored. */
export function numericClaims(text: string | undefined): Set<string> {
  const claims = new Set<string>();
  if (!text) return claims;
  for (const match of text.matchAll(NUMBER_UNIT)) {
    const value = match[1];
    const unit = match[2];
    if (!value || !unit) continue;
    claims.add(canonicalNumber(value, unit));
  }
  return claims;
}

/**
 * Compatible unit families, expressed in a family base unit. Only these
 * conversions are applied; every other unit forms its own family keyed by
 * its exact (canonical) unit string, so unknown or incompatible units are
 * compared only against the same unit string, never across units.
 */
const UNIT_FAMILIES: Readonly<
  Record<string, { readonly family: string; readonly factor: number }>
> = {
  g: { family: "mass:mg", factor: 1_000 },
  mg: { family: "mass:mg", factor: 1 },
  µg: { family: "mass:mg", factor: 0.001 },
  μg: { family: "mass:mg", factor: 0.001 },
  mcg: { family: "mass:mg", factor: 0.001 },
  l: { family: "volume:ml", factor: 1_000 },
  ml: { family: "volume:ml", factor: 1 },
  cl: { family: "volume:ml", factor: 10 },
};

function normalizedClaimKey(claim: string): { readonly family: string; readonly key: string } {
  const separator = claim.indexOf(" ");
  const valueText = separator < 0 ? claim : claim.slice(0, separator);
  const unit = (separator < 0 ? "" : claim.slice(separator + 1)).trim().toLowerCase();
  const known = UNIT_FAMILIES[unit];
  const family = known?.family ?? `unit:${unit}`;
  const numeric = Number(valueText);
  if (!Number.isFinite(numeric)) return { family, key: valueText };
  const normalized = numeric * (known?.factor ?? 1);
  // Round away binary floating-point residue (0.01 l is 10 ml; 100 mcg is
  // 0.1 mg) so equivalent quantities share one key.
  return { family, key: String(Math.round(normalized * 1_000_000) / 1_000_000) };
}

function divergence(left: ReadonlySet<string>, right: ReadonlySet<string>): string[] {
  const byFamily = (claims: ReadonlySet<string>) => {
    const families = new Map<string, Map<string, string[]>>();
    for (const claim of claims) {
      const { family, key } = normalizedClaimKey(claim);
      const values = families.get(family) ?? new Map<string, string[]>();
      const tokens = values.get(key) ?? [];
      tokens.push(claim);
      values.set(key, tokens);
      families.set(family, values);
    }
    return families;
  };
  const leftFamilies = byFamily(left);
  const rightFamilies = byFamily(right);
  const differing = new Set<string>();
  for (const [family, leftValues] of leftFamilies) {
    const rightValues = rightFamilies.get(family);
    if (!rightValues) continue;
    // Only quantities that appear on one side are divergent: a number both
    // passages state (in any compatible unit) is agreement, not a
    // disagreement to report. Reported tokens keep their original unit.
    for (const [key, tokens] of leftValues) {
      if (!rightValues.has(key)) for (const token of tokens) differing.add(token);
    }
    for (const [key, tokens] of rightValues) {
      if (!leftValues.has(key)) for (const token of tokens) differing.add(token);
    }
  }
  return [...differing].sort((a, b) => a.localeCompare(b));
}

function claimSections(sectionCodes: readonly string[]): string[] {
  return [...new Set(sectionCodes.filter((code) => !NON_CLAIM_SECTIONS.has(code)))];
}

/**
 * Report passages that make a comparable claim about the same medicine and
 * section from different sources.
 *
 * Three conditions are required, because co-occurrence alone is not a
 * disagreement: the passages share a medicine, they share a section that is a
 * real claim (`other` excluded), and they speak in the same claim scope. The
 * group must also span either two authority levels or two sources at one
 * level: equal-level sources (for example BDPM and DailyMed, both level 3)
 * are reported as a tie with `preferredChunkId: null`, because precedence
 * ranks levels, not equals. The numeric evidence is reported separately so
 * the model can tell a measured divergence from a wording difference, and
 * it is only computed for clinical prose: a register chunk lists many
 * products, so its numbers are not one claim. This is a deterministic hint,
 * not a ranking change: the model sees both passages and applies the
 * precedence rule where one exists.
 *
 * The result is ordered (numeric divergences first, then the most authoritative
 * conflict). Use {@link findAuthorityOverlapReport} to see the total and whether
 * a limit cut the list; {@link findAuthorityOverlaps} applies the documented
 * default budget and returns only the array.
 */
function collectAuthorityOverlaps(chunks: readonly AuthorityOverlapInput[]): AuthorityOverlap[] {
  const groups = new Map<string, AuthorityOverlapInput[]>();
  for (const chunk of chunks) {
    if (chunk.medicineIds.length === 0) continue;
    const sections = claimSections(chunk.sectionCodes);
    if (sections.length === 0) continue;
    for (const medicineId of new Set(chunk.medicineIds)) {
      for (const sectionCode of sections) {
        const key = `${medicineId}\u0000${sectionCode}`;
        const group = groups.get(key);
        if (group) group.push(chunk);
        else groups.set(key, [chunk]);
      }
    }
  }

  const merged = new Map<string, AuthorityOverlap>();
  for (const group of groups.values()) {
    const byChunk = new Map<string, AuthorityOverlapInput>();
    for (const chunk of group) byChunk.set(chunk.chunkId, chunk);
    const entries = [...byChunk.values()];

    const byScope = new Map<ClaimScope, AuthorityOverlapInput[]>();
    for (const entry of entries) {
      const scope = claimScopeForSource(entry.sourceId);
      const scoped = byScope.get(scope) ?? [];
      scoped.push(entry);
      byScope.set(scope, scoped);
    }

    for (const [scope, scoped] of byScope) {
      if (scoped.length < 2) continue;
      const levels = new Set(scoped.map((entry) => entry.authorityLevel));
      const scopedSourceIds = new Set(scoped.map((entry) => entry.sourceId));
      // Cross-level groups are the original case; a single level is only
      // reportable when different sources share it, so two chunks of one
      // source at level 3 stay unreported while BDPM vs DailyMed (both 3)
      // is a genuine tie the precedence rule cannot settle.
      if (levels.size < 2 && scopedSourceIds.size < 2) continue;

      const lowestLevel = Math.min(...levels);
      const preferredCandidates = scoped.filter((entry) => entry.authorityLevel === lowestLevel);
      const preferred = preferredCandidates[0]!;
      const sameLevelTie =
        preferredCandidates.length > 1 &&
        new Set(preferredCandidates.map((entry) => entry.sourceId)).size > 1;
      const tiedChunkIds = sameLevelTie ? preferredCandidates.map((entry) => entry.chunkId) : [];
      const preferredChunkId = sameLevelTie ? null : preferred.chunkId;

      const differing = new Set<string>();
      let numbersCompared = false;
      // A register chunk is a list of products, not one claim: comparing the
      // union of every strength in two lists says nothing about either row.
      // Register reconciliation compares names and statuses, not numbers.
      if (scope === "clinical") {
        // `preferred` is only the numeric anchor: in a tie it is the first
        // lowest-level chunk, and if it carries no numbers the first tied
        // chunk that does anchors the comparison instead.
        let anchor = preferred;
        if (sameLevelTie && numericClaims(anchor.content).size === 0) {
          anchor =
            preferredCandidates.find((entry) => numericClaims(entry.content).size > 0) ?? preferred;
        }
        const anchorClaims = numericClaims(anchor.content);
        for (const entry of scoped) {
          if (entry.chunkId === anchor.chunkId) continue;
          const claims = numericClaims(entry.content);
          if (claims.size === 0 || anchorClaims.size === 0) continue;
          numbersCompared = true;
          for (const value of divergence(anchorClaims, claims)) differing.add(value);
        }
      }

      const signature = scoped
        .map((entry) => entry.chunkId)
        .sort()
        .join("\u0000");
      const existing = merged.get(signature);
      const sectionCodes = new Set(scoped.flatMap((entry) => entry.sectionCodes));
      const medicineIds = new Set(scoped.flatMap((entry) => entry.medicineIds));
      const authorityGap = Math.max(...levels) - Math.min(...levels);

      if (existing) {
        const mergedDivergence = [...new Set([...existing.numericDivergence, ...differing])].sort(
          (a, b) => a.localeCompare(b),
        );
        merged.set(signature, {
          ...existing,
          medicineIds: [...new Set([...existing.medicineIds, ...medicineIds])].sort(),
          sectionCodes: [...new Set([...existing.sectionCodes, ...sectionCodes])].sort(),
          authorityGap: Math.max(existing.authorityGap, authorityGap),
          numericDivergence: mergedDivergence,
          numbersCompared: existing.numbersCompared || numbersCompared,
          conflictType: mergedDivergence.length > 0 ? "numeric" : existing.conflictType,
        });
        continue;
      }

      merged.set(signature, {
        medicineIds: [...medicineIds].sort(),
        sectionCodes: [...sectionCodes].sort(),
        claimScope: scope,
        entries: scoped.map((entry) => ({
          chunkId: entry.chunkId,
          sourceId: entry.sourceId,
          sourceName: entry.sourceName,
          authorityLevel: entry.authorityLevel,
          authorityLabel: authorityLabel(entry.authorityLevel),
          claimScope: scope,
        })),
        preferredChunkId,
        sameLevelTie,
        tiedChunkIds,
        preferredAuthorityLevel: preferred.authorityLevel,
        authorityGap,
        numericDivergence: [...differing].sort((a, b) => a.localeCompare(b)),
        numbersCompared,
        conflictType: classifyConflict({
          entries: scoped,
          preferred,
          numericDivergence: [...differing],
        }),
      });
    }
  }

  return [...merged.values()].sort(
    (left, right) =>
      Number(right.numericDivergence.length > 0) - Number(left.numericDivergence.length > 0) ||
      left.preferredAuthorityLevel - right.preferredAuthorityLevel ||
      right.authorityGap - left.authorityGap ||
      right.entries.length - left.entries.length ||
      (left.preferredChunkId ?? "").localeCompare(right.preferredChunkId ?? "") ||
      (left.tiedChunkIds[0] ?? "").localeCompare(right.tiedChunkIds[0] ?? ""),
  );
}

/**
 * The ordered overlaps with the limit's effect made observable.
 *
 * A caller that applies a budget can report `total` and `truncated` instead of
 * dropping groups silently. `limit: null` returns everything; the default is
 * {@link AUTHORITY_OVERLAP_DEFAULT_LIMIT}.
 */
export function findAuthorityOverlapReport(
  chunks: readonly AuthorityOverlapInput[],
  options: AuthorityOverlapOptions = {},
): AuthorityOverlapReport {
  const ordered = collectAuthorityOverlaps(chunks);
  const limit = resolveAuthorityOverlapLimit(options.limit);
  const overlaps = limit === null ? ordered : ordered.slice(0, limit);
  return {
    overlaps,
    total: ordered.length,
    truncated: overlaps.length < ordered.length,
    limit,
  };
}

/**
 * Report passages that make a comparable claim about the same medicine and
 * section from different sources, bounded by the default policy.
 *
 * This is the array-only view used by the retrieval service; callers that need
 * to know whether groups were dropped use {@link findAuthorityOverlapReport}.
 */
export function findAuthorityOverlaps(
  chunks: readonly AuthorityOverlapInput[],
  options: AuthorityOverlapOptions = {},
): AuthorityOverlap[] {
  return [...findAuthorityOverlapReport(chunks, options).overlaps];
}
