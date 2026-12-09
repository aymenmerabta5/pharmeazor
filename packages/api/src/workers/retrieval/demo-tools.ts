/**
 * Run the deterministic retrieval tools without the UI.
 *
 *   bun run retrieval:demo-tools
 *
 * This is the checkpoint evidence for "at least one real tool": it calls the
 * same services the agent tools call (registry lookup, Thesaurus interaction
 * lookup) against the real Postgres tables and prints the rows. It needs the
 * database and `.env.local`; it does not need the embedding server, because
 * neither lookup is a retrieval arm.
 *
 * It is read-only: no row is written.
 */

import {
  createInteractionServiceFromEnv,
  createRegistryServiceFromEnv,
} from "../../composition/retrieval";

const registry = await createRegistryServiceFromEnv().lookup({ query: "DOLIPRANE", limit: 3 });
console.log(
  JSON.stringify(
    {
      tool: "lookup_algerian_registry",
      query: registry.query,
      total: registry.total,
      truncated: registry.truncated,
      products: registry.products.map((product) => ({
        brand: product.brand,
        dci: product.dci,
        registrationNumber: product.registrationNumber,
        registrationStatus: product.registrationStatus,
        schedule: product.schedule,
      })),
      disclaimer: registry.disclaimer,
    },
    null,
    2,
  ),
);

const interaction = await createInteractionServiceFromEnv().lookup({
  a: "warfarine",
  b: "paracétamol",
});
console.log(
  JSON.stringify(
    {
      tool: "check_interaction",
      a: interaction.a,
      b: interaction.b,
      noListedInteraction: interaction.noListedInteraction,
      interactions: interaction.interactions.map((entry) => ({
        a: entry.a,
        b: entry.b,
        severity: entry.severity,
        severityRank: entry.severityRank,
        severityLabels: entry.severityLabels,
        edition: entry.edition,
        sourceId: entry.sourceId,
      })),
      absenceNotice: interaction.absenceNotice,
      disclaimer: interaction.disclaimer,
    },
    null,
    2,
  ),
);
