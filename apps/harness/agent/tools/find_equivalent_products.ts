import { defineTool } from "eve/tools";
import { z } from "zod";

import {
  findEquivalentProducts,
  foldKgText,
  parseNameQuery,
  resolveMedicineName,
  type NameIndexEntry,
  type NameResolutionCandidate,
} from "@repo/modules/retrieval";

import {
  fetchRegistryNameIndex,
  lookupProductRegister,
  type RegistryClientProduct,
} from "../lib/registry-client.ts";

/**
 * Register equivalence lookup.
 *
 * The register repeats the same medicine under several brands. `findEquivalentProducts`
 * groups products by base substance + dosage + form, the same partition the
 * measured name-resolution fixture checks. This tool is the production wrapper:
 * it resolves the requested medicine to one register row (surfacing ambiguity
 * instead of choosing), then reads every row of that substance and returns the
 * equivalence group with each member's register provenance.
 *
 * Candidate generation is a bounded slim name index (registration number,
 * folded brand/substance, dosage, form, status, ATC code), resolved locally
 * with the staged deterministic resolver over the FULL index. A substring
 * pre-filter would miss internal typos (`CAMOXYL`, `DOLIZRANE`) entirely, so
 * the index is fetched whole (server-capped, `truncated` flagged when the
 * register outgrows the cap) and full rows are loaded afterwards by the
 * resolved registration numbers / substance. This is a per-call fetch: the
 * register is ~9.5k slim rows read once per tool call, the same bounded
 * per-resolution read the graph name index performs; no cross-call cache is
 * kept, so a register change is visible on the next call and no stale index
 * can be served. Revisit caching only if call volume measures as a problem.
 *
 * It is register data, not clinical evidence: equivalence here is substance +
 * dosage + form, never therapeutic equivalence, and a register row is not an
 * indication or a recommendation.
 */

/** The register route pages at 25 rows; one page per lookup keeps the read bounded. */
export const REGISTRY_PAGE_LIMIT = 25;
/** Hard cap on rows read for one substance-equivalence lookup, across pages. */
export const MAX_EQUIVALENT_ROWS = 200;
const MAX_RESOLUTION_CANDIDATES = 10;

interface LookupTrace {
  readonly query: string;
  readonly kind: string;
  readonly offset?: number;
  readonly total: number;
  readonly truncated: boolean;
}

function registryKey(product: RegistryClientProduct): string {
  return [product.registrationNumber, product.brand, product.dosage ?? "", product.form ?? ""].join(
    "|",
  );
}

/** Stable identity for a register row. The wire carries no graph node id. */
export function registryEntryId(product: RegistryClientProduct): string {
  return `register:${registryKey(product)}`;
}

/**
 * One name-index entry per register row. The salt/base folding and strength
 * parsing live in the resolver, so the tool passes the register fields through
 * unchanged instead of pre-normalising them.
 */
export function registryNameEntries(products: readonly RegistryClientProduct[]): NameIndexEntry[] {
  return products.map((product) => ({
    id: registryEntryId(product),
    kind: "product" as const,
    label: product.brand,
    aliases: [product.brand, product.registrationNumber, ...(product.dci ? [product.dci] : [])],
    ...(product.dosage ? { dosage: product.dosage } : {}),
    ...(product.form ? { form: product.form } : {}),
    substances: product.dci ? [product.dci] : [],
  }));
}

/**
 * One class entry per distinct ATC code present in the index, so an ATC-code
 * query (`N02BE01`) resolves to its class instead of `not_found`. The label is
 * the code itself, which is what the resolver's ATC stage matches.
 */
export function registryClassEntries(products: readonly RegistryClientProduct[]): NameIndexEntry[] {
  const codes = new Map<string, string>();
  for (const product of products) {
    const code = product.dciCode?.trim().toUpperCase() ?? "";
    if (code.length > 0) codes.set(code, code);
  }
  return [...codes.values()].map((code) => ({
    id: `register-class:${code}`,
    kind: "class" as const,
    label: code,
    aliases: [code],
  }));
}

export function mergeRegistryProducts(
  target: Map<string, RegistryClientProduct>,
  products: readonly RegistryClientProduct[],
  overwrite = false,
): void {
  for (const product of products) {
    const id = registryEntryId(product);
    if (overwrite || !target.has(id)) target.set(id, product);
  }
}

/**
 * The register route matches its whole query as one substring against the
 * brand or the DCI (registry.ts), so a query with a dosage or a form can only
 * miss. The fallback lookup therefore carries the bare medicine name; dosage
 * and form are kept for the resolver, which selects the presentation among
 * the rows. (The primary path resolves over the full name index instead;
 * this name is still reported as provenance for the substring fallback.)
 */
export function registerLookupName(medicine: string): string {
  const parsed = parseNameQuery(medicine);
  const name = parsed.name
    .trim()
    .replace(/^[\s.,;:()/+-]+|[\s.,;:()/+-]+$/gu, "")
    .trim();
  return name.length > 0 ? name : medicine.trim();
}

/** Append a fragment only when it is not already part of the query text. */
export function appendUnlessPresent(query: string, fragment: string | undefined): string {
  if (fragment === undefined) return query;
  const trimmed = fragment.trim();
  if (trimmed.length === 0) return query;
  if (foldKgText(query).includes(foldKgText(trimmed))) return query;
  return `${query} ${trimmed}`.replace(/\s+/gu, " ").trim();
}

function registerSummary(product: RegistryClientProduct) {
  return {
    registrationNumber: product.registrationNumber,
    brand: product.brand,
    dci: product.dci,
    dosage: product.dosage,
    form: product.form,
    pack: product.pack,
    registrationStatus: product.registrationStatus,
    holder: product.holder,
    medicineIds: product.medicineIds,
  };
}

function nearMatchSummaries(candidates: readonly NameResolutionCandidate[]) {
  return candidates.map((candidate) => ({
    id: candidate.id,
    label: candidate.label,
    kind: candidate.kind,
    matchBasis: candidate.matchBasis,
    matchedName: candidate.matchedName,
    editDistance: candidate.editDistance,
  }));
}

/**
 * Hedge sentence for a resolved match that has a fuzzy rival one edit step
 * further away: the resolver already decided, but a rival at winner+1 is a
 * spelling risk the answer must not hide.
 */
function nearRivalHedge(
  winnerDistance: number | null,
  nearMatches: readonly NameResolutionCandidate[],
): string {
  if (winnerDistance === null) return "";
  const rivals = nearMatches.filter((candidate) => candidate.editDistance === winnerDistance + 1);
  if (rivals.length === 0) return "";
  const labels = rivals.map((candidate) => `\`${candidate.label}\``).join(", ");
  return (
    ` A similarly spelled rival is close (${labels} at edit distance ${winnerDistance + 1}, ` +
    `one further than the match at ${winnerDistance}); confirm the intended spelling with ` +
    `the user instead of presenting the match as certain.`
  );
}

/**
 * Load full register rows for slim index seeds by registration number.
 * Registration numbers can be shared across brands, so the rows are keyed by
 * the same stable entry id the index used; the caller picks the exact seed.
 */
async function loadFullProductRows(
  principalId: string,
  seeds: readonly RegistryClientProduct[],
  target: Map<string, RegistryClientProduct>,
  lookups: LookupTrace[],
  fullIds?: Set<string>,
): Promise<boolean> {
  let truncated = false;
  const queried = new Set<string>();
  for (const seed of seeds) {
    if (queried.has(seed.registrationNumber)) continue;
    queried.add(seed.registrationNumber);
    const page = await lookupProductRegister(principalId, {
      query: seed.registrationNumber,
      kind: "registration",
      limit: REGISTRY_PAGE_LIMIT,
      offset: 0,
      includeWithdrawn: true,
    });
    lookups.push({
      query: seed.registrationNumber,
      kind: "registration",
      offset: 0,
      total: page.total,
      truncated: page.truncated,
    });
    truncated = truncated || page.truncated;
    mergeRegistryProducts(target, page.products, true);
    for (const product of page.products) fullIds?.add(registryEntryId(product));
  }
  return truncated;
}

/** Page one substance lookup to the row cap; `truncated` stays honest past it. */
async function loadSubstanceProducts(
  principalId: string,
  dci: string,
  target: Map<string, RegistryClientProduct>,
  lookups: LookupTrace[],
  fullIds?: Set<string>,
): Promise<{ total: number; truncated: boolean }> {
  let offset = 0;
  let total = 0;
  let fetchedRows = 0;
  const seen = new Set<string>();
  while (fetchedRows < MAX_EQUIVALENT_ROWS) {
    const page = await lookupProductRegister(principalId, {
      query: dci,
      kind: "substance",
      limit: REGISTRY_PAGE_LIMIT,
      offset,
      includeWithdrawn: true,
    });
    total = page.total;
    fetchedRows += page.products.length;
    lookups.push({
      query: dci,
      kind: "substance",
      offset,
      total: page.total,
      truncated: page.truncated,
    });
    if (page.products.length === 0) break;
    const fresh = page.products.filter((product) => !seen.has(registryEntryId(product)));
    for (const product of page.products) {
      seen.add(registryEntryId(product));
      fullIds?.add(registryEntryId(product));
    }
    mergeRegistryProducts(target, page.products, true);
    offset += page.products.length;
    // A repeated page means the server ignored the offset (older route):
    // stop instead of looping, and let `fetchedRows < total` flag it.
    if (fresh.length === 0 && fetchedRows > page.products.length) break;
    if (offset >= total) break;
  }
  return { total, truncated: fetchedRows < total };
}

export default defineTool({
  description:
    "Find the registered products that are equivalent to a medicine: same base substance, same dosage, same " +
    "pharmaceutical form. Use it when the user asks for equivalents, generics, alternatives, other brands of the " +
    "same medicine, or every presentation of a substance. Abbreviated or misspelled brand names are resolved " +
    "against the full register name index, so a typo can still match; an ATC code (for example N02BE01) resolves " +
    "to its class instead — say so and ask for a brand or substance rather than presenting products as equivalents. " +
    "Pass the brand or substance as `medicine`; pass " +
    "`dosage` and `form` when the user states them, so one presentation is selected instead of all of them. " +
    "The tool returns the target register row and every equivalent row with its registration number, brand, " +
    "DCI, dosage, form, holder, registration status and medicine ids. " +
    "Equivalence here is substance + dosage + form, NOT therapeutic equivalence: it does not compare excipients, " +
    "release mechanism, bioavailability or indication, and it must never be presented as 'interchangeable'. " +
    "It is register data, not clinical evidence: never derive an indication, a dose, a contraindication or a " +
    "safety judgement from it. " +
    "If `resolved` is false or `verdict` is `ambiguous`, ask the user which product they mean; never pick one " +
    "silently. If a member is `withdrawn` or `non_renewed`, report that status plainly and never present it as " +
    "available. If `truncated` is true, the register held more rows than were read: say the list may be " +
    "incomplete instead of presenting it as complete.",
  inputSchema: z.object({
    medicine: z
      .string()
      .min(2)
      .max(128)
      .describe(
        "Brand name (DOLIPRANE), substance (paracétamol), registration number, or ATC code (N02BE01) of the medicine.",
      ),
    dosage: z
      .string()
      .min(1)
      .max(64)
      .optional()
      .describe(
        "Strength as the user or a passage states it (500MG, 100 mg/5 ml), to select one presentation.",
      ),
    form: z
      .string()
      .min(1)
      .max(64)
      .optional()
      .describe("Pharmaceutical form (comprimé, gélule, sirop), to select one presentation."),
  }),
  async execute(input, ctx) {
    const principal =
      ctx.session.auth.current?.principalId ?? ctx.session.auth.initiator?.principalId;
    if (!principal) {
      throw new Error(
        "Equivalent-product lookup requires an authenticated caller; this session has no principal.",
      );
    }

    const medicine = input.medicine.trim();
    const registerQuery = registerLookupName(medicine);
    const resolutionQuery = appendUnlessPresent(
      appendUnlessPresent(medicine, input.dosage),
      input.form,
    );

    // Candidate generation: the bounded slim name index, resolved whole.
    // A substring first page could never surface an internal typo, which is
    // exactly the miss this replaces. If the index route is unavailable the
    // old substring page remains as a fallback so the tool degrades to its
    // previous behaviour instead of failing.
    const lookups: LookupTrace[] = [];
    const products = new Map<string, RegistryClientProduct>();
    let nameIndexAvailable = true;
    let nameIndexTotal = 0;
    let registerPageTruncated = false;
    let disclaimer: string | undefined;
    try {
      const index = await fetchRegistryNameIndex(principal, { includeWithdrawn: true });
      mergeRegistryProducts(products, index.products);
      nameIndexTotal = index.total;
      registerPageTruncated = index.truncated;
      disclaimer = index.disclaimer;
      lookups.push({
        query: "",
        kind: "name_index",
        total: index.total,
        truncated: index.truncated,
      });
    } catch {
      nameIndexAvailable = false;
      const first = await lookupProductRegister(principal, {
        query: registerQuery,
        kind: "auto",
        limit: REGISTRY_PAGE_LIMIT,
        includeWithdrawn: true,
      });
      mergeRegistryProducts(products, first.products);
      registerPageTruncated = first.truncated;
      disclaimer = first.disclaimer;
      lookups.push({
        query: registerQuery,
        kind: "auto",
        offset: 0,
        total: first.total,
        truncated: first.truncated,
      });
    }

    const provenanceNameIndex = {
      available: nameIndexAvailable,
      total: nameIndexTotal,
      truncated: registerPageTruncated && nameIndexAvailable,
    };
    const baseProvenance = {
      register:
        "Algerian medicines register: Ministry of Health nomenclature and Pharm'Net catalogue",
      route: "/api/retrieval/registry",
      nameIndex: provenanceNameIndex,
    };

    const pool = [...products.values()];
    const resolution = resolveMedicineName(
      resolutionQuery,
      [...registryNameEntries(pool), ...registryClassEntries(pool)],
      { kinds: ["product", "class"], limit: MAX_RESOLUTION_CANDIDATES },
    );
    const resolverTruncated = resolution.truncated;
    const productCandidates = resolution.candidates.filter(
      (candidate) => candidate.kind === "product",
    );
    const classCandidates = resolution.candidates.filter((candidate) => candidate.kind === "class");
    const nearMatches = nearMatchSummaries(resolution.nearMatches);

    // ATC-code query resolved to a class: guidance, never fabricated
    // product equivalents for a specific medicine.
    const singleClass =
      resolution.verdict === "resolved" && classCandidates.length === 1
        ? classCandidates[0]!
        : undefined;
    if (singleClass) {
      const atcCode = foldKgText(singleClass.label).toUpperCase();
      const rowsWithAtcCode = pool.filter(
        (product) => (product.dciCode?.trim().toUpperCase() ?? "") === atcCode,
      ).length;
      return {
        medicine,
        registerQuery,
        resolutionQuery,
        resolved: true,
        verdict: resolution.verdict,
        target: null,
        matchedClass: {
          atcCode,
          label: singleClass.label,
          kind: singleClass.kind,
          matchBasis: singleClass.matchBasis,
          matchedName: singleClass.matchedName,
          editDistance: singleClass.editDistance,
        },
        classCandidates: [],
        registerRowsWithAtcCode: rowsWithAtcCode,
        candidates: [],
        nearMatches,
        equivalence: null,
        equivalenceUnavailableReason: "atc_class_query",
        truncated: registerPageTruncated || resolverTruncated,
        registerPageTruncated,
        resolverTruncated,
        provenance: { ...baseProvenance, lookups },
        disclaimer,
        guidance:
          `The query is the ATC code \`${atcCode}\`, a therapeutic class, not one specific product. ` +
          `Say which class it is and that ${rowsWithAtcCode} register row(s) in the bounded name index carry ` +
          `this code; do not present any of them as equivalent products, and ask which brand, substance, ` +
          `dosage or form the user means.` +
          nearRivalHedge(singleClass.editDistance, resolution.nearMatches) +
          (registerPageTruncated || resolverTruncated
            ? " If `truncated` is true, say the candidate list may be incomplete."
            : ""),
      };
    }

    const singleProduct =
      resolution.verdict === "resolved" && productCandidates.length === 1
        ? productCandidates[0]!
        : undefined;

    if (!singleProduct) {
      // Load full rows for the product candidates so summaries carry pack,
      // holder and withdrawal facts the slim index does not.
      const seeds = productCandidates.flatMap((candidate) => {
        const product = products.get(candidate.id);
        return product ? [product] : [];
      });
      if (seeds.length > 0) {
        registerPageTruncated =
          (await loadFullProductRows(principal, seeds, products, lookups)) || registerPageTruncated;
      }
      return {
        medicine,
        registerQuery,
        resolutionQuery,
        resolved: false,
        verdict: resolution.verdict,
        target: null,
        matchedClass: null,
        classCandidates: classCandidates.map((candidate) => ({
          id: candidate.id,
          label: candidate.label,
          kind: candidate.kind,
          atcCode: candidate.label,
          matchBasis: candidate.matchBasis,
          matchedName: candidate.matchedName,
          editDistance: candidate.editDistance,
        })),
        candidates: productCandidates.flatMap((candidate) => {
          const product = products.get(candidate.id);
          return product
            ? [
                {
                  ...registerSummary(product),
                  matchBasis: candidate.matchBasis,
                  matchedName: candidate.matchedName,
                  editDistance: candidate.editDistance,
                },
              ]
            : [];
        }),
        nearMatches,
        truncated: registerPageTruncated || resolverTruncated,
        registerPageTruncated,
        resolverTruncated,
        provenance: { ...baseProvenance, lookups },
        disclaimer,
        guidance:
          "Do not answer with one product. Say the name is ambiguous or not listed, show the candidates " +
          "with their registration numbers and dosages, and ask which presentation the user means. " +
          "If the list is empty, say the register does not list the name instead of substituting a " +
          "similar brand. If `truncated` is true, say the candidate list may be incomplete." +
          (classCandidates.length > 0
            ? " A candidate can be an ATC class code: ask for a brand or substance instead of presenting it as a product."
            : ""),
      };
    }

    // Resolved product: load its full row, then every full row of its
    // substance (paged to the cap) for the equivalence grouping.
    // The candidate came from the index pool, so its row is present; the
    // registration load above replaces the slim row with the full row under
    // the same entry id.
    const seed = products.get(singleProduct.id)!;
    // Equivalence members are full rows only: slim index rows beyond the
    // substance-read cap must not inflate the group (§ loadSubstanceProducts).
    // On the substring fallback the first page already holds full rows.
    const fullIds = new Set<string>(
      nameIndexAvailable ? [] : pool.map((product) => registryEntryId(product)),
    );
    registerPageTruncated =
      (await loadFullProductRows(principal, [seed], products, lookups, fullIds)) ||
      registerPageTruncated;
    const target = products.get(registryEntryId(seed)) ?? seed;

    let substanceTruncated = false;
    if (target.dci) {
      const paged = await loadSubstanceProducts(principal, target.dci, products, lookups, fullIds);
      substanceTruncated = paged.truncated;
    }
    registerPageTruncated = registerPageTruncated || substanceTruncated;

    const fullProducts = [...products.values()].filter((product) =>
      fullIds.has(registryEntryId(product)),
    );
    const group = findEquivalentProducts(
      registryEntryId(target),
      registryNameEntries(fullProducts),
    );
    const members = (group?.productIds ?? []).flatMap((id) => {
      const product = products.get(id);
      return product ? [product] : [];
    });
    const pageTruncated = registerPageTruncated;

    return {
      medicine,
      registerQuery,
      resolutionQuery,
      resolved: true,
      verdict: resolution.verdict,
      target: registerSummary(target),
      matchedClass: null,
      classCandidates: [],
      nearMatches,
      equivalence: group
        ? {
            key: group.key,
            substanceKeys: group.substanceKeys,
            strength: group.strength,
            formKey: group.formKey,
            members: members.map(registerSummary),
            registered: members
              .filter((product) => product.registrationStatus === "registered")
              .map((product) => product.registrationNumber),
            notRegistered: members
              .filter(
                (product) =>
                  product.registrationStatus === "withdrawn" ||
                  product.registrationStatus === "non_renewed",
              )
              .map((product) => ({
                registrationNumber: product.registrationNumber,
                registrationStatus: product.registrationStatus,
                withdrawalDate: product.withdrawalDate,
                withdrawalReason: product.withdrawalReason,
              })),
            statusUnknown: members
              .filter(
                (product) =>
                  product.registrationStatus !== "registered" &&
                  product.registrationStatus !== "withdrawn" &&
                  product.registrationStatus !== "non_renewed",
              )
              .map((product) => ({
                registrationNumber: product.registrationNumber,
                registrationStatus: product.registrationStatus,
              })),
          }
        : null,
      // A null group must never read as "no equivalents": say why it is unavailable.
      equivalenceUnavailableReason: group
        ? null
        : target.dci
          ? "no_equivalence_key"
          : "target_has_no_substance",
      truncated: pageTruncated || resolverTruncated,
      registerPageTruncated: pageTruncated,
      resolverTruncated,
      provenance: { ...baseProvenance, lookups },
      disclaimer,
      guidance:
        "Present each equivalent by brand, dosage and form with its registration number and status. " +
        "Say that the grouping is substance + dosage + form and not therapeutic equivalence. " +
        "Report withdrawn or non-renewed rows plainly and never recommend them; an `unknown` " +
        "status is not a clearance, say the register did not state the status. " +
        "This is register data: for indications, doses or contraindications call " +
        "`search_medical_corpus`. If `truncated` is true, say the list may be incomplete " +
        "(`registerPageTruncated` = the register read was bounded, `resolverTruncated` = the " +
        "name resolver capped its candidate list). " +
        nearRivalHedge(singleProduct.editDistance, resolution.nearMatches) +
        (group
          ? ""
          : "`equivalence` is null because the register row cannot support a group " +
            "(`equivalenceUnavailableReason`): say the group is unavailable, never that there are " +
            "no equivalent products."),
    };
  },
});
