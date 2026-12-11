import { defineTool } from "eve/tools";
import { z } from "zod";

import {
  findEquivalentProducts,
  foldKgText,
  parseNameQuery,
  resolveMedicineName,
  type NameIndexEntry,
} from "@repo/modules/retrieval";

import { lookupProductRegister, type RegistryClientProduct } from "../lib/registry-client.ts";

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
 * It is register data, not clinical evidence: equivalence here is substance +
 * dosage + form, never therapeutic equivalence, and a register row is not an
 * indication or a recommendation.
 */

/** The register route pages at 25 rows; one page per lookup keeps the read bounded. */
export const REGISTRY_PAGE_LIMIT = 25;
const MAX_RESOLUTION_CANDIDATES = 10;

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

export function mergeRegistryProducts(
  target: Map<string, RegistryClientProduct>,
  products: readonly RegistryClientProduct[],
): void {
  for (const product of products) {
    const id = registryEntryId(product);
    if (!target.has(id)) target.set(id, product);
  }
}

/**
 * The register route matches its whole query as one substring against the
 * brand or the DCI (registry.ts), so a query with a dosage or a form can only
 * miss. The lookup therefore carries the bare medicine name; dosage and form
 * are kept for the resolver, which selects the presentation among the rows.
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

export default defineTool({
  description:
    "Find the registered products that are equivalent to a medicine: same base substance, same dosage, same " +
    "pharmaceutical form. Use it when the user asks for equivalents, generics, alternatives, other brands of the " +
    "same medicine, or every presentation of a substance. Pass the brand or substance as `medicine`; pass " +
    "`dosage` and `form` when the user states them, so one presentation is selected instead of all of them. " +
    "The tool returns the target register row and every equivalent row with its registration number, brand, " +
    "DCI, dosage, form, holder, registration status and medicine ids. " +
    "Equivalence here is substance + dosage + form, NOT therapeutic equivalence: it does not compare excipients, " +
    "release mechanism, bioavailability or indication, and it must never be presented as 'interchangeable'. " +
    "It is register data, not clinical evidence: never derive an indication, a dose, a contraindication or a " +
    "safety judgement from it. " +
    "If `resolved` is false or `verdict` is `ambiguous`, ask the user which product they mean; never pick one " +
    "silently. If a member is `withdrawn` or `non_renewed`, report that status plainly and never present it as " +
    "available. If `truncated` is true, the register held more rows than the bounded page: say the list may be " +
    "incomplete instead of presenting it as complete.",
  inputSchema: z.object({
    medicine: z
      .string()
      .min(2)
      .max(128)
      .describe(
        "Brand name (DOLIPRANE), substance (paracétamol), or registration number of the medicine.",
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

    const first = await lookupProductRegister(principal, {
      query: registerQuery,
      kind: "auto",
      limit: REGISTRY_PAGE_LIMIT,
      includeWithdrawn: true,
    });
    const products = new Map<string, RegistryClientProduct>();
    mergeRegistryProducts(products, first.products);

    const resolution = resolveMedicineName(
      resolutionQuery,
      registryNameEntries([...products.values()]),
      { kinds: ["product"], limit: MAX_RESOLUTION_CANDIDATES },
    );
    const named = resolution.candidates.flatMap((candidate) => {
      const product = products.get(candidate.id);
      return product ? [{ candidate, product }] : [];
    });
    const registerPageTruncated = first.truncated;
    const resolverTruncated = resolution.truncated;

    if (resolution.verdict !== "resolved" || named.length !== 1) {
      return {
        medicine,
        registerQuery,
        resolutionQuery,
        resolved: false,
        verdict: resolution.verdict,
        candidates: named.map(({ candidate, product }) => ({
          ...registerSummary(product),
          matchBasis: candidate.matchBasis,
          matchedName: candidate.matchedName,
          editDistance: candidate.editDistance,
        })),
        nearMatches: resolution.nearMatches.map((candidate) => ({
          label: candidate.label,
          matchBasis: candidate.matchBasis,
          editDistance: candidate.editDistance,
        })),
        truncated: registerPageTruncated || resolverTruncated,
        registerPageTruncated,
        resolverTruncated,
        provenance: {
          register:
            "Algerian medicines register: Ministry of Health nomenclature and Pharm'Net catalogue",
          route: "/api/retrieval/registry",
          lookups: [
            {
              query: registerQuery,
              kind: "auto",
              total: first.total,
              truncated: first.truncated,
            },
          ],
        },
        disclaimer: first.disclaimer,
        guidance:
          "Do not answer with one product. Say the name is ambiguous or not listed, show the candidates " +
          "with their registration numbers and dosages, and ask which presentation the user means. " +
          "If the list is empty, say the register does not list the name instead of substituting a " +
          "similar brand. If `truncated` is true, say the candidate list may be incomplete.",
      };
    }

    const target = named[0]!.product;
    const second = target.dci
      ? await lookupProductRegister(principal, {
          query: target.dci,
          kind: "substance",
          limit: REGISTRY_PAGE_LIMIT,
          includeWithdrawn: true,
        })
      : null;
    if (second) mergeRegistryProducts(products, second.products);

    const group = findEquivalentProducts(
      registryEntryId(target),
      registryNameEntries([...products.values()]),
    );
    const members = (group?.productIds ?? []).flatMap((id) => {
      const product = products.get(id);
      return product ? [product] : [];
    });
    const pageTruncated = first.truncated || (second?.truncated ?? false);

    return {
      medicine,
      registerQuery,
      resolutionQuery,
      resolved: true,
      target: registerSummary(target),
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
      provenance: {
        register:
          "Algerian medicines register: Ministry of Health nomenclature and Pharm'Net catalogue",
        route: "/api/retrieval/registry",
        lookups: [
          { query: registerQuery, kind: "auto", total: first.total, truncated: first.truncated },
          ...(second
            ? [
                {
                  query: target.dci ?? "",
                  kind: "substance",
                  total: second.total,
                  truncated: second.truncated,
                },
              ]
            : []),
        ],
      },
      disclaimer: first.disclaimer,
      guidance:
        "Present each equivalent by brand, dosage and form with its registration number and status. " +
        "Say that the grouping is substance + dosage + form and not therapeutic equivalence. " +
        "Report withdrawn or non-renewed rows plainly and never recommend them; an `unknown` " +
        "status is not a clearance, say the register did not state the status. " +
        "This is register data: for indications, doses or contraindications call " +
        "`search_medical_corpus`. If `truncated` is true, say the list may be incomplete " +
        "(`registerPageTruncated` = the register page was bounded, `resolverTruncated` = the " +
        "name resolver capped its candidate list). " +
        (group
          ? ""
          : "`equivalence` is null because the register row cannot support a group " +
            "(`equivalenceUnavailableReason`): say the group is unavailable, never that there are " +
            "no equivalent products."),
    };
  },
});
