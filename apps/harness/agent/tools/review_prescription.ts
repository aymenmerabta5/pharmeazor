import { defineTool } from "eve/tools";
import { z } from "zod";

import { PRESCRIPTION_LIMITS, type PrescriptionMention } from "@repo/contracts";
import { foldKgText, type NameIndexEntry } from "@repo/modules/retrieval";
import {
  reviewPrescription,
  type PrescriptionInteractionService,
  type PrescriptionResolutionSource,
} from "@repo/modules/retrieval/prescription";

import { lookupInteractions } from "../lib/interaction-client.ts";
import { lookupProductRegister, type RegistryClientProduct } from "../lib/registry-client.ts";
import {
  mergeRegistryProducts,
  registerLookupName,
  registryNameEntries,
} from "./find_equivalent_products.ts";

/**
 * Fictional-prescription review.
 *
 * The two halves already exist as separate tools: the register resolves a
 * brand to its DCI, and the Thesaurus answers one pair. This tool joins them:
 * parse the pasted list, resolve every line without silently choosing a
 * presentation, and check every unordered pair. It reports rows; it never
 * writes, corrects or validates a prescription.
 */

/** The register route pages at 25 rows; one page per lookup keeps the read bounded. */
const REGISTRY_PAGE_LIMIT = 25;
/** One Thesaurus page per pair; more than a pair needs is still bounded. */
const INTERACTION_PAIR_LIMIT = 25;

interface RegisterPage {
  readonly products: ReadonlyMap<string, RegistryClientProduct>;
  readonly truncated: boolean;
}

/**
 * The register query is the bare medicine name: the route matches its whole
 * query as one substring, so carrying the strength would only miss.
 */
export function prescriptionRegisterQuery(mention: PrescriptionMention): string {
  return registerLookupName(mention.name);
}

/**
 * Name-index entries for one register page: every product row plus one
 * substance entry per DCI.
 *
 * The resolver's exact stage compares the whole query, strength included, so a
 * product whose brand differs from its DCI is only reachable through the
 * ingredient stage - and that stage reads substance entries. Without the DCI
 * entries, `WARFARINE 5 mg` would be "not found" while the register lists it
 * under a brand.
 */
export function prescriptionNameEntries(
  products: readonly RegistryClientProduct[],
): NameIndexEntry[] {
  const entries: NameIndexEntry[] = [...registryNameEntries(products)];
  const seen = new Set<string>();
  for (const product of products) {
    const dci = product.dci?.trim();
    if (!dci) continue;
    const key = foldKgText(dci);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    entries.push({
      id: `substance:${key}`,
      kind: "substance",
      label: dci,
      aliases: [dci],
    });
  }
  return entries;
}

export default defineTool({
  description:
    "Review a pasted FICTIONAL prescription text: one medicine per line, optionally with a strength and an " +
    "administration instruction. It parses a bounded list, resolves every line against the Algerian medicines " +
    "register, and checks every pair of resolved medicines in the ANSM Thesaurus of drug interactions. " +
    "Returns each alert with the ANSM constraint level, its rank, the exact Thesaurus passage, the source and " +
    "the edition, plus one entry per pair saying whether it was checked, skipped or failed. " +
    "Use it when the user pastes a prescription-like list and wants the medicines recognised and the " +
    "interactions between all of them reviewed. Never ask for or repeat patient identifiers: use fictional or " +
    "de-identified text only. " +
    "Pasted text is processed by the configured model provider that runs this harness, so anything pasted " +
    "here leaves this deployment for that provider; warn the user of that before they paste anything real. " +
    "It NEVER prescribes: it does not validate, correct, complete or re-write a prescription, does not choose a " +
    "dose or a treatment, and never says an ordonnance is safe. " +
    "If a medicine is ambiguous or not found, ask which product is meant; never pick one silently, and never " +
    "check interactions against a guessed name. " +
    "No listed interaction is NOT safety: repeat the absence notice for every pair without a listed interaction. " +
    "A failed pair is unknown, not clear. The Thesaurus is a foreign institutional reference (September 2023 " +
    "edition): it supplements the Algerian SmPC and never replaces it.",
  inputSchema: z.object({
    text: z
      .string()
      .min(1)
      .max(PRESCRIPTION_LIMITS.maxTextChars)
      .describe(
        "Pasted prescription text, one medicine per line. Header lines (doctor, patient, date) are ignored. " +
          `At most ${PRESCRIPTION_LIMITS.maxMedicines} medicine lines are reviewed. Use fictional or ` +
          "de-identified text only: pasted text goes to the configured model provider.",
      ),
  }),
  async execute(input, ctx) {
    const principal =
      ctx.session.auth.current?.principalId ?? ctx.session.auth.initiator?.principalId;
    if (!principal) {
      throw new Error(
        "Prescription review requires an authenticated caller; this session has no principal.",
      );
    }

    const registerCache = new Map<string, Promise<RegisterPage>>();
    const loadRegister = (query: string): Promise<RegisterPage> => {
      const cached = registerCache.get(query);
      if (cached) return cached;
      const pending = lookupProductRegister(principal, {
        query,
        kind: "auto",
        limit: REGISTRY_PAGE_LIMIT,
        includeWithdrawn: true,
      }).then((page) => {
        const products = new Map<string, RegistryClientProduct>();
        mergeRegistryProducts(products, page.products);
        return { products, truncated: page.truncated };
      });
      registerCache.set(query, pending);
      return pending;
    };

    const resolve = async (mention: PrescriptionMention): Promise<PrescriptionResolutionSource> => {
      const page = await loadRegister(prescriptionRegisterQuery(mention));
      return {
        entries: prescriptionNameEntries([...page.products.values()]),
        truncated: page.truncated,
        thesaurusName(candidate) {
          const product = page.products.get(candidate.id);
          if (product?.dci) return product.dci;
          if (candidate.kind === "substance" || candidate.kind === "class") {
            return candidate.label;
          }
          return null;
        },
        describe(candidate) {
          const product = page.products.get(candidate.id);
          if (!product) return null;
          return {
            registrationNumber: product.registrationNumber,
            dosage: product.dosage ?? undefined,
            form: product.form ?? undefined,
            registrationStatus: product.registrationStatus,
            dci: product.dci ?? undefined,
          };
        },
      };
    };

    const interactions: PrescriptionInteractionService = {
      async lookup(request) {
        return lookupInteractions(principal, {
          a: request.a,
          ...(request.b === undefined ? {} : { b: request.b }),
          limit: request.limit ?? INTERACTION_PAIR_LIMIT,
        });
      },
    };

    const review = await reviewPrescription(input.text, { resolve, interactions });
    if (!review.ok) {
      return {
        ...review,
        guidance:
          "The prescription was not reviewed: fix the named issue and paste a shorter, line-based list. " +
          "Nothing was resolved and no interaction was checked, so nothing is cleared. " +
          "Remind the user that pasted text is processed by the configured model provider, so only " +
          "fictional or de-identified text should ever be pasted.",
      };
    }

    return {
      ...review,
      guidance:
        "Report the recognised medicine lines first, then every alert: quote the ANSM level with its rank, " +
        "the exact passage, the source and the edition. " +
        "For an ambiguous or not-found line, show the candidates and ask which product is meant; never choose " +
        "one. A skipped pair was not checked. " +
        "For every pair without a listed interaction, say the Thesaurus lists no interaction and repeat the " +
        "absence notice; never say the combination is safe. A failed pair means the lookup failed: say it is " +
        "unknown, not clear. " +
        "This is a documentation aid, not a prescription: do not validate, correct or complete the " +
        "ordonnance, and do not choose doses or treatments. " +
        "The pasted text was processed by the configured model provider; if the user mentions real " +
        "identifiers, tell them to use fictional or de-identified text only. " +
        (review.truncated
          ? "The result is truncated: say the list or a lookup was bounded. "
          : "") +
        "The Thesaurus is a foreign reference; the Algerian SmPC remains the reference.",
    };
  },
});
