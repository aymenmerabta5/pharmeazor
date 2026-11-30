/**
 * Evidence fate report.
 *
 *   bun run retrieval:diagnose -- --trace packages/benchmark/data/v2/retrieval-trace.jsonl
 *
 * Prints, per language, how many gold clusters were found and which stage lost
 * the rest: reranker ordering, fusion truncation, or the arms themselves. This
 * is a diagnostic over a recorded trace; it does not call Postgres, Neo4j or
 * TEI and it never changes a retrieval setting.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseEvidenceGoldJsonl, indexEvidenceGold } from "../retrieval/evidence";
import { classifyEvidenceFates, summarizeFates, summarizeFatesByLanguage } from "../retrieval/fate";
import { loadRetrievalTrace } from "../retrieval/trace";

const DEFAULT_TRACE = resolve("packages/benchmark/data/v2/retrieval-trace.jsonl");
const DEFAULT_GOLD = resolve("packages/benchmark/data/v2/gold_evidence.jsonl");
const DEFAULT_QUESTIONS = resolve("packages/benchmark/data/v1/questions.jsonl");

interface QuestionRow {
  readonly question_id: string;
  readonly language: string;
}

function argument(name: string, fallback: string): string {
  const index = process.argv.indexOf(`--${name}`);
  return index !== -1 && process.argv[index + 1] ? process.argv[index + 1]! : fallback;
}

function percent(value: number): string {
  return `${(value * 100).toFixed(2)}%`;
}

async function main(): Promise<void> {
  const tracePath = resolve(argument("trace", DEFAULT_TRACE));
  const goldPath = resolve(argument("gold", DEFAULT_GOLD));
  const questionsPath = resolve(argument("questions", DEFAULT_QUESTIONS));
  const outArg = argument("out", "");
  const topK = Number(argument("top", "10"));

  const trace = await loadRetrievalTrace(tracePath);
  const gold = indexEvidenceGold(parseEvidenceGoldJsonl(await readFile(goldPath, "utf8")));
  const questions = (await readFile(questionsPath, "utf8"))
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as QuestionRow);
  const languageByQuestion = new Map(
    questions.map((question) => [question.question_id, question.language]),
  );

  const rows = [...trace.rows.values()];
  const missingArms = rows.filter((row) => !row.candidate_arms || !row.candidate_order).length;
  if (missingArms > 0) {
    throw new Error(
      `${missingArms} trace rows have no candidate_arms/candidate_order; re-record the trace with the current benchmark writer`,
    );
  }

  const fates = classifyEvidenceFates({
    rows,
    gold,
    languageByQuestion,
    topK: Number.isFinite(topK) && topK > 0 ? topK : 10,
  });
  const overall = summarizeFates(fates);
  const byLanguage = summarizeFatesByLanguage(fates);

  console.log(`# Evidence fate (${overall.questions} questions, top ${topK})`);
  console.log(`trace: ${tracePath}`);
  console.log("");
  console.log(
    "| language | clusters | found | rerank-loss | fusion-loss | arm-miss | found share |",
  );
  console.log("| --- | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const [language, summary] of Object.entries(byLanguage)) {
    console.log(
      `| ${language} | ${summary.clusters} | ${summary.found} | ${summary.rerankLoss} | ${summary.fusionLoss} | ${summary.armMiss} | ${percent(summary.foundShare)} |`,
    );
  }
  console.log(
    `| all | ${overall.clusters} | ${overall.found} | ${overall.rerankLoss} | ${overall.fusionLoss} | ${overall.armMiss} | ${percent(overall.foundShare)} |`,
  );

  const lost = fates.filter((fate) => fate.fate !== "found");
  if (lost.length > 0) {
    console.log("");
    console.log("Lost clusters:");
    for (const fate of lost) {
      console.log(
        `  ${fate.fate.padEnd(11)} ${fate.question_id} ${fate.language} ${fate.evidence_key.slice(0, 8)} ` +
          `arm=${fate.best_arm ?? "-"}${fate.best_arm_rank === null ? "" : `#${fate.best_arm_rank}`} ` +
          `poolRank=${fate.pool_rank ?? "-"}`,
      );
    }
  }

  if (outArg) {
    const outPath = resolve(outArg);
    await mkdir(dirname(outPath), { recursive: true });
    const payload = {
      schema_version: "retrieval-fate-v1",
      trace: tracePath,
      trace_hash: trace.traceHash,
      config_hash: trace.configHash,
      top_k: topK,
      overall,
      by_language: byLanguage,
      clusters: fates,
    };
    await writeFile(outPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    console.log("");
    console.log(`report_written=${outPath}`);
  }
}

await main();
