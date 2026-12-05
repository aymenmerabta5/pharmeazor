/**
 * Retired knowledge-graph entity sidecar.
 *
 * The `kg_*` tables were an abandoned design: the graph projection lives in
 * Neo4j (`docs/KG.md`) and no code ever wrote these Postgres tables. Their
 * DDL and Drizzle definitions were removed together, so there is one fewer
 * hand-synchronised schema to maintain.
 *
 * The module itself stays because `src/schema/index.ts` is generator-owned and
 * still re-exports `./kg`; deleting the file breaks the generated barrel and
 * the `ghostinit sync --check` gate. It intentionally exports nothing.
 */
export {};
