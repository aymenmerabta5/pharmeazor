import { sql, type SQL } from "drizzle-orm";
import { db } from "@repo/database";
import type {
  InteractionEntry,
  InteractionLookupInput,
  InteractionPage,
  InteractionPort,
} from "@repo/services/retrieval";

import { textArray } from "./sql";

/**
 * Postgres adapter for the ANSM Thesaurus interaction table.
 *
 * Two things make this more than a pair lookup:
 *
 * - The Thesaurus states many interactions at class level (`antivitamines K +
 *   ...`), so each input expands to itself plus the classes it belongs to.
 *   Without that expansion, a query for `warfarine + paracétamol` misses the
 *   class-level warning that the SmPC lists.
 * - The table is small (a few thousand rows) and fully normalized, so exact
 *   matching is the right tool. A fuzzy match would let a look-alike name
 *   inherit another drug's interaction, which is the failure this table exists
 *   to prevent.
 *
 * One extra row is fetched so `truncated` reflects the table, not the page.
 */

interface InteractionRow {
  [key: string]: unknown;
  pair_key: string;
  a_label: string;
  b_label: string;
  severity: string;
  severity_rank: number;
  severity_labels: string[] | null;
  risk_text: string | null;
  source_pages: number[] | null;
  source_id: string;
  source_url: string;
  edition: string;
  medicine_ids: string[] | null;
  total: number;
}

function toEntry(row: InteractionRow): InteractionEntry {
  return {
    pairKey: row.pair_key,
    a: row.a_label,
    b: row.b_label,
    severity: row.severity,
    severityRank: Number(row.severity_rank),
    severityLabels: row.severity_labels ?? [],
    riskText: row.risk_text,
    sourcePages: row.source_pages ?? [],
    sourceId: row.source_id,
    sourceUrl: row.source_url,
    edition: row.edition,
    medicineIds: row.medicine_ids ?? [],
  };
}

/** The input itself plus every Thesaurus class it belongs to. */
function expandedTerms(value: string): SQL {
  return sql`(
    SELECT term FROM unnest(${textArray([value])}::text[]) AS term
    UNION
    SELECT class_norm FROM retrieval_interaction_classes WHERE substance_norm = ${value}
  )`;
}

export const postgresInteractions: InteractionPort = {
  async lookupInteractions(input: InteractionLookupInput): Promise<InteractionPage> {
    const aTerms = expandedTerms(input.aNorm);
    const condition =
      input.bNorm === null
        ? sql`(a_norm IN ${aTerms} OR b_norm IN ${aTerms})`
        : sql`((a_norm IN ${aTerms} AND b_norm IN ${expandedTerms(input.bNorm)})
               OR (b_norm IN ${aTerms} AND a_norm IN ${expandedTerms(input.bNorm)}))`;

    const result = await db.execute<InteractionRow>(sql`
      SELECT pair_key, a_label, b_label, severity, severity_rank, severity_labels,
             risk_text, source_pages, source_id, source_url, edition, medicine_ids,
             CAST(count(*) OVER () AS int) AS total
      FROM retrieval_interactions
      WHERE ${condition}
      ORDER BY severity_rank ASC, a_label ASC, b_label ASC
      LIMIT ${input.limit + 1}
    `);

    const rows = result.rows;
    return {
      entries: rows.slice(0, input.limit).map(toEntry),
      total: Number(rows[0]?.total ?? 0),
      truncated: rows.length > input.limit,
    };
  },
};
