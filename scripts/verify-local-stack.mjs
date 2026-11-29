#!/usr/bin/env node
/**
 * Local retrieval stack check.
 *
 * The two TEI servers are the only part of the stack that can look "up" while
 * being unusable: a CUDA backend that lost the startup race keeps the
 * container running but never listens. This checks the contract the adapters
 * depend on, and reports the WSL memory policy that keeps the VM bounded.
 *
 *   bun run stack:verify
 */
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const services = [
  ["embeddings", process.env.RETRIEVAL_EMBEDDING_URL ?? "http://127.0.0.1:8081"],
  ["reranker", process.env.RETRIEVAL_RERANKER_URL ?? "http://127.0.0.1:8082"],
];

async function probe(name, base) {
  const url = `${base.replace(/\/+$/, "")}/health`;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
    return { name, url, ok: response.ok, detail: `HTTP ${response.status}` };
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : null;
    return { name, url, ok: false, detail: code ?? String(error) };
  }
}

async function wslPolicy() {
  const path = join(homedir(), ".wslconfig");
  try {
    const text = await readFile(path, "utf8");
    return {
      path,
      bounded: /^\s*memory\s*=/m.test(text),
      reclaims: /^\s*autoMemoryReclaim\s*=/m.test(text),
    };
  } catch {
    return { path, bounded: false, reclaims: false, missing: true };
  }
}

const results = await Promise.all(services.map(([name, base]) => probe(name, base)));
const policy = await wslPolicy();
let failed = false;

for (const result of results) {
  const state = result.ok ? "ok" : "FAIL";
  console.log(`${state.padEnd(4)} ${result.name.padEnd(10)} ${result.url} (${result.detail})`);
  if (!result.ok) failed = true;
}

if (!policy.bounded || !policy.reclaims) {
  console.log(
    `warn .wslconfig at ${policy.path} ${policy.missing ? "is missing" : "lacks memory/autoMemoryReclaim"};` +
      " the VM can grow to the host cap and keep model files cached.",
  );
} else {
  console.log(`ok   wsl        ${policy.path} bounds memory and reclaims cache`);
}

if (failed) {
  console.log("");
  console.log("Remediation:");
  console.log("  docker compose --env-file .env.local --profile retrieval up -d");
  console.log("  docker logs pharmeazor-retrieval-reranker-1 | grep 'startup gate'");
  console.log("The reranker must log a gate pass before it starts; if it is stuck");
  console.log("starting, recreate it so the entrypoint gate applies:");
  console.log("  docker compose --env-file .env.local --profile retrieval up -d --force-recreate");
  process.exitCode = 1;
}
