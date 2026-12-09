#!/usr/bin/env node
/**
 * Build the Arabic experiment question and query-variant files.
 *
 *   node packages/benchmark/scripts/build-arabic-variants.mjs
 *
 * The translation source is `translations-ar-v1.json`; this script only
 * derives the JSONL inputs the trace CLI reads. It is deterministic: rerunning
 * it rewrites the same bytes.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../../..");
const experiment = join(root, "packages/benchmark/data/v2/experiments/arabic-multilingual");
const translations = JSON.parse(
  await readFile(join(experiment, "translations-ar-v1.json"), "utf8"),
);

const questionRows = (
  await readFile(join(root, "packages/benchmark/data/v1/questions.jsonl"), "utf8")
)
  .split(/\r?\n/)
  .filter(Boolean)
  .map((line) => JSON.parse(line));
const byId = new Map(questionRows.map((row) => [row.question_id, row]));

const jsonl = (rows) => rows.map((row) => JSON.stringify(row)).join("\n") + "\n";

const arQuestions = [];
const frQuestions = [];
const enQuestions = [];
const arVariants = [];
const frVariants = [];
const enVariants = [];
const combinedVariants = [];

for (const translation of translations.questions) {
  const question = byId.get(translation.question_id);
  if (!question) throw new Error(`unknown question ${translation.question_id}`);
  if (question.question !== translation.ar) {
    throw new Error(`Arabic source drift for ${translation.question_id}`);
  }
  arQuestions.push(question);
  frQuestions.push({ ...question, question: translation.fr });
  enQuestions.push({ ...question, question: translation.en });
  arVariants.push({
    question_id: translation.question_id,
    variants: [{ id: "ar", query: translation.ar }],
    rerank_query: translation.ar,
  });
  frVariants.push({
    question_id: translation.question_id,
    variants: [{ id: "fr", query: translation.fr }],
    rerank_query: translation.fr,
  });
  enVariants.push({
    question_id: translation.question_id,
    variants: [{ id: "en", query: translation.en }],
    rerank_query: translation.en,
  });
  combinedVariants.push({
    question_id: translation.question_id,
    variants: [
      { id: "ar", query: translation.ar },
      { id: "fr", query: translation.fr },
      { id: "en", query: translation.en },
    ],
    // Rerank in the language that carries most of the corpus. The candidate
    // pool still contains the Arabic and English lists; only the cross-encoder
    // query is held fixed so the comparison against the French arm isolates
    // the fusion step.
    rerank_query: translation.fr,
  });
}

const outputs = {
  "questions-ar.jsonl": jsonl(arQuestions),
  "questions-ar-fr.jsonl": jsonl(frQuestions),
  "questions-ar-en.jsonl": jsonl(enQuestions),
  "variants-ar.jsonl": jsonl(arVariants),
  "variants-fr.jsonl": jsonl(frVariants),
  "variants-en.jsonl": jsonl(enVariants),
  "variants-combined.jsonl": jsonl(combinedVariants),
};

for (const [name, content] of Object.entries(outputs)) {
  await writeFile(join(experiment, name), content, "utf8");
  console.log(`wrote ${join(experiment, name).replace(root + "\\", "")}`);
}
console.log(`questions=${arQuestions.length} source=${translations.schema}`);
