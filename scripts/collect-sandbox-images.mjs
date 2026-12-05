#!/usr/bin/env bun
/**
 * Packages the Docker sandbox templates that `eve build` prepared.
 *
 * Eve records one prepared artifact per agent sandbox in
 * `apps/harness/.output/.eve/compile/sandbox-prepared-artifacts.json`, and the
 * compiled server bundles that record. Production never rebuilds a missing
 * template, and the image lives on the Docker daemon that ran the build. A
 * CI-built application image is deployed to a different host, so the prepared
 * images travel inside the application image and
 * `scripts/load-sandbox-images.mjs` loads them into the production daemon.
 *
 * The archives are written outside `.eve`, because `.dockerignore` excludes
 * `.eve` from the image build context.
 *
 * Usage:
 *   bun scripts/collect-sandbox-images.mjs
 */
import { spawn, spawnSync } from "node:child_process";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";

const ROOT = resolve(import.meta.dirname, "..");
const MANIFEST = join(ROOT, "apps/harness/.output/.eve/compile/sandbox-prepared-artifacts.json");
const OUTPUT = join(ROOT, "apps/harness/sandbox-images");
const IMAGE_REFERENCE = /^eve-sandbox-template:[A-Za-z0-9._-]+$/;

if (process.env.VERCEL?.trim()) {
  console.info("Vercel builds use the hosted sandbox provider; no Docker templates to collect.");
  process.exit(0);
}

function runDocker(args, options = {}) {
  const result = spawnSync("docker", args, {
    encoding: "utf8",
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  });
  if (result.error) {
    throw new Error(`Could not run the Docker CLI: ${result.error.message}`);
  }
  return result;
}

function imageExists(reference) {
  const result = runDocker(["image", "inspect", reference]);
  return result.status === 0;
}

async function saveImage(reference, archivePath) {
  const child = spawn("docker", ["save", reference], {
    shell: false,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exit = new Promise((resolveExit, rejectExit) => {
    child.once("error", rejectExit);
    child.once("close", (code) => resolveExit(code ?? 1));
  });
  try {
    await pipeline(child.stdout, createGzip(), createWriteStream(archivePath));
  } catch (error) {
    child.kill("SIGKILL");
    await exit.catch(() => {});
    rmSync(archivePath, { force: true });
    throw error;
  }
  const code = await exit;
  if (code !== 0) {
    rmSync(archivePath, { force: true });
    throw new Error(`docker save failed for ${reference} with exit code ${code}`);
  }
}

if (!existsSync(MANIFEST)) {
  throw new Error(
    `The Eve build did not record its sandbox artifacts at ${MANIFEST}. ` +
      "Run `eve build` before packaging the sandbox templates.",
  );
}

let prepared;
try {
  prepared = JSON.parse(readFileSync(MANIFEST, "utf8"));
} catch (error) {
  throw new Error(`Could not read ${MANIFEST}: ${error instanceof Error ? error.message : error}`);
}
if (
  prepared?.kind !== "eve-sandbox-prepared-artifacts" ||
  prepared?.version !== 2 ||
  !Array.isArray(prepared?.entries)
) {
  throw new Error(`Unexpected sandbox artifact manifest at ${MANIFEST}.`);
}

const references = new Set();
for (const entry of prepared.entries) {
  if (entry?.providerName !== "docker") continue;
  const reference = entry?.artifact?.imageReference;
  if (typeof reference !== "string" || !IMAGE_REFERENCE.test(reference)) {
    throw new Error(`Unexpected Docker sandbox template reference: ${String(reference)}`);
  }
  references.add(reference);
}
if (references.size === 0) {
  throw new Error(
    "The Eve build recorded no Docker sandbox templates. " +
      "Run `eve build` without --skip-sandbox-prewarm before packaging the image.",
  );
}

rmSync(OUTPUT, { force: true, recursive: true });
mkdirSync(OUTPUT, { recursive: true });

const images = [];
for (const reference of [...references].sort()) {
  if (!imageExists(reference)) {
    throw new Error(
      `The prepared sandbox template ${reference} is missing from the Docker daemon. ` +
        "Run `eve build` again on the daemon that prepares the sandbox.",
    );
  }
  const archive = `${reference.replace(/[^A-Za-z0-9._-]/g, "_")}.tar.gz`;
  await saveImage(reference, join(OUTPUT, archive));
  images.push({ reference, archive });
  console.info(`Packaged sandbox template ${reference}.`);
}

writeFileSync(
  join(OUTPUT, "manifest.json"),
  `${JSON.stringify({ version: 1, images }, null, 2)}\n`,
  "utf8",
);
console.info(`Wrote ${images.length} sandbox template archive(s) to ${OUTPUT}.`);
