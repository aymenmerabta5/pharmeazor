#!/usr/bin/env bun
/**
 * Loads the prepared Docker sandbox templates into the host Docker daemon.
 *
 * `scripts/collect-sandbox-images.mjs` packages the images that `eve build`
 * prepared. Production never rebuilds a missing template, so the CD workflow
 * runs this script in a one-shot container before starting the application
 * stack. The script is idempotent: an image that is already present is skipped.
 *
 * Usage:
 *   bun scripts/load-sandbox-images.mjs
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const DIRECTORY = join(ROOT, "apps/harness/sandbox-images");
const MANIFEST = join(DIRECTORY, "manifest.json");
const IMAGE_REFERENCE = /^eve-sandbox-template:[A-Za-z0-9._-]+$/;

if (!existsSync(MANIFEST)) {
  throw new Error(`The prepared sandbox image manifest is missing: ${MANIFEST}`);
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

let manifest;
try {
  manifest = JSON.parse(readFileSync(MANIFEST, "utf8"));
} catch (error) {
  throw new Error(`Could not read ${MANIFEST}: ${error instanceof Error ? error.message : error}`);
}

if (manifest?.version !== 1 || !Array.isArray(manifest.images) || manifest.images.length === 0) {
  throw new Error(`Invalid sandbox image manifest at ${MANIFEST}`);
}
const images = manifest.images;

for (const image of images) {
  if (typeof image?.reference !== "string" || !IMAGE_REFERENCE.test(image.reference)) {
    throw new Error(`Invalid sandbox image reference in ${MANIFEST}`);
  }
  if (
    typeof image.archive !== "string" ||
    image.archive.length === 0 ||
    basename(image.archive) !== image.archive
  ) {
    throw new Error(`Invalid sandbox image archive in ${MANIFEST}`);
  }
  const archive = join(DIRECTORY, image.archive);
  if (!existsSync(archive)) {
    throw new Error(`The sandbox image archive is missing: ${archive}`);
  }

  const inspect = runDocker(["image", "inspect", image.reference]);
  if (inspect.status === 0) {
    console.info(`Sandbox template ${image.reference} is already loaded.`);
    continue;
  }

  const load = spawnSync("docker", ["load", "--input", archive], {
    shell: false,
    stdio: "inherit",
  });
  if (load.error) {
    throw new Error(`Could not run the Docker CLI: ${load.error.message}`);
  }
  if (load.status !== 0) {
    throw new Error(`docker load failed for ${archive} with exit code ${load.status}`);
  }
  console.info(`Loaded sandbox template ${image.reference}.`);
}
