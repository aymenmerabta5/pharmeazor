#!/usr/bin/env node
/**
 * Summarize the Arabic multilingual experiment.
 *
 *   node packages/benchmark/scripts/arabic-report.mjs
 *
 * Reads the recorded traces and the report CLI output. The report CLI owns the
 * evidence metrics; this script adds candidate recall@20 (the report records
 * @50 only), per-category cells, and paired deltas. It writes metrics.json next
 * to the traces.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../../..");
const experiment = join(root, "packages/benchmark/data/v2/experiments/arabic-multilingual");
const goldPath = join(root, "packages/benchmark/data/v2/gold_evidence.jsonl");
const questionsPath = join(root, "packages/benchmark/data/v1/questions.jsonl");

const readJsonl = async (path) =>
  (await readFile(path, "utf8"))
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));

const gold = new Map((await readJsonl(goldPath)).map((row) => [row.question_id, row]));
const questions = new Map((await readJsonl(questionsPath)).map((row) => [row.question_id, row]));

const arms = [
  { id: "A-ar", trace: "trace-ar.jsonl", report: "report-ar.json" },
  { id: "B-fr", trace: "trace-fr.jsonl", report: "report-fr.json" },
  { id: "B-en", trace: "trace-en.jsonl", report: "report-en.json" },
  { id: "D-equal", trace: "trace-combined.jsonl", report: "report-combined.json" },
  { id: "D-half", trace: "trace-combined-half.jsonl", report: "report-combined-half.json" },
];

const byQuestion = (rows) => new Map(rows.map((row) => [row.question_id, row]));

function candidateRecall(row, goldRow, depth) {
  const top = new Set(row.candidate_chunk_ids.slice(0, depth));
  const hits = goldRow.evidence.filter((cluster) =>
    cluster.chunk_ids.some((id) => top.has(id)),
  ).length;
  return hits / goldRow.evidence.length;
}

function aggregate(rows, goldRows, questionsById) {
  const categories = new Map();
  const perQuestion = [];
  for (const row of rows) {
    const goldRow = goldRows.get(row.question_id);
    const question = questionsById.get(row.question_id);
    if (!goldRow || !question) continue;
    const c20 = candidateRecall(row, goldRow, 20);
    const c50 = candidateRecall(row, goldRow, 50);
    const reportRow = row.reportRow;
    const metrics = reportRow.metrics;
    perQuestion.push({
      question_id: row.question_id,
      category: question.category,
      "candidate_recall@20": c20,
      "candidate_recall@50": c50,
      "evidence_recall@1": metrics.evidence1,
      "evidence_recall@5": metrics.evidence5,
      "evidence_recall@10": metrics.evidence10,
      evidence_mrr: metrics.evidenceMrr,
      "evidence_ndcg@10": metrics.evidenceNdcg,
    });
    const cell = categories.get(question.category) ?? {
      questions: 0,
      "candidate_recall@20": 0,
      "candidate_recall@50": 0,
      "evidence_recall@1": 0,
      "evidence_recall@5": 0,
      "evidence_recall@10": 0,
      evidence_mrr: 0,
      "evidence_ndcg@10": 0,
    };
    cell.questions += 1;
    cell["candidate_recall@20"] += c20;
    cell["candidate_recall@50"] += c50;
    cell["evidence_recall@1"] += metrics.evidence1;
    cell["evidence_recall@5"] += metrics.evidence5;
    cell["evidence_recall@10"] += metrics.evidence10;
    cell.evidence_mrr += metrics.evidenceMrr;
    cell["evidence_ndcg@10"] += metrics.evidenceNdcg;
    categories.set(question.category, cell);
  }
  const mean = (key) => perQuestion.reduce((sum, row) => sum + row[key], 0) / perQuestion.length;
  const perCategory = Object.fromEntries(
    [...categories.entries()].map(([name, cell]) => [
      name,
      Object.fromEntries(
        Object.entries(cell).map(([key, value]) => [
          key,
          key === "questions" ? value : value / cell.questions,
        ]),
      ),
    ]),
  );
  return {
    questions: perQuestion.length,
    "candidate_recall@20": mean("candidate_recall@20"),
    "candidate_recall@50": mean("candidate_recall@50"),
    "evidence_recall@1": mean("evidence_recall@1"),
    "evidence_recall@5": mean("evidence_recall@5"),
    "evidence_recall@10": mean("evidence_recall@10"),
    evidence_mrr: mean("evidence_mrr"),
    "evidence_ndcg@10": mean("evidence_ndcg@10"),
    per_category: perCategory,
    per_question: perQuestion,
  };
}

const summaries = [];
for (const arm of arms) {
  const trace = await readJsonl(join(experiment, arm.trace));
  const report = JSON.parse(await readFile(join(experiment, arm.report), "utf8"));
  const reportByQuestion = byQuestion(report.rerank.per_question);
  const rows = trace.map((row) => ({
    ...row,
    reportRow: reportByQuestion.get(row.question_id),
  }));
  const summary = aggregate(rows, gold, questions);
  summaries.push({
    id: arm.id,
    trace: arm.trace,
    report: arm.report,
    config: trace[0]?.config ?? null,
    ...summary,
  });
}

function paired(candidate, baseline) {
  const base = new Map(baseline.per_question.map((row) => [row.question_id, row]));
  const metrics = [
    "candidate_recall@20",
    "candidate_recall@50",
    "evidence_recall@10",
    "evidence_mrr",
  ];
  const output = {};
  for (const metric of metrics) {
    let wins = 0;
    let losses = 0;
    let ties = 0;
    let delta = 0;
    for (const row of candidate.per_question) {
      const other = base.get(row.question_id);
      const change = row[metric] - other[metric];
      delta += change;
      if (change > 0) wins += 1;
      else if (change < 0) losses += 1;
      else ties += 1;
    }
    output[metric] = {
      mean_delta: delta / candidate.per_question.length,
      wins,
      losses,
      ties,
    };
  }
  return output;
}

const byId = new Map(summaries.map((summary) => [summary.id, summary]));
const comparisons = {
  "B-fr-A": paired(byId.get("B-fr"), byId.get("A-ar")),
  "B-en-A": paired(byId.get("B-en"), byId.get("A-ar")),
  "D-equal-A": paired(byId.get("D-equal"), byId.get("A-ar")),
  "D-equal-B-fr": paired(byId.get("D-equal"), byId.get("B-fr")),
  "D-half-B-fr": paired(byId.get("D-half"), byId.get("B-fr")),
};

const output = {
  schema: "arabic-multilingual-metrics-v1",
  generated_at: new Date().toISOString(),
  index: "pharmeazor (V1, 7,245 chunks, 7,147 model context notes)",
  n: 10,
  caveats: [
    "n=10; every per-category cell is 1-2 questions. Treat the cells as directional.",
    "No Arabic source document exists in the index; Arabic queries retrieve French and English chunks.",
    "The translations are one translator's output; drug names, brands, doses, and negation were checked by hand but not back-translated.",
    "candidate recall@50 is computed from the fused pool recorded in the trace; it can be lower than the pool size because the pool is truncated.",
  ],
  arms: summaries,
  comparisons,
};

await writeFile(join(experiment, "metrics.json"), `${JSON.stringify(output, null, 2)}\n`, "utf8");
console.log(`wrote ${join(experiment, "metrics.json")}`);
for (const summary of summaries) {
  console.log(
    `${summary.id.padEnd(8)} cand@20=${(summary["candidate_recall@20"] * 100).toFixed(1)} ` +
      `cand@50=${(summary["candidate_recall@50"] * 100).toFixed(1)} ` +
      `E@10=${(summary["evidence_recall@10"] * 100).toFixed(1)} ` +
      `MRR=${summary.evidence_mrr.toFixed(3)} nDCG=${summary["evidence_ndcg@10"].toFixed(3)}`,
  );
}
