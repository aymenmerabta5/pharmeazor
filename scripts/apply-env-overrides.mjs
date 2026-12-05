#!/usr/bin/env bun
/**
 * Applies a block of KEY=VALUE overrides to the generated `.env.local`.
 *
 * CI builds the deployable image with the same schema-safe placeholders that
 * the other jobs use, then overlays the production build-time values (public
 * URLs, analytics keys, and similar values that Next.js inlines) from the
 * `PRODUCTION_BUILD_ENV` repository secret. Server-only credentials stay out of
 * this file and are injected at runtime by the host secret store or Compose
 * `env_file`.
 *
 * Usage:
 *   ENV_OVERRIDES="$(cat .env.production.build)" bun scripts/apply-env-overrides.mjs
 *
 * The script never prints values. Missing or empty overrides are an error so a
 * production build cannot silently fall back to localhost URLs.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const TARGET = resolve(ROOT, ".env.local");
const SOURCE = process.env.ENV_OVERRIDES ?? "";

if (!SOURCE.trim()) {
  throw new Error(
    "ENV_OVERRIDES is required; set the PRODUCTION_BUILD_ENV repository secret " +
      "(BETTER_AUTH_URL, NEXT_PUBLIC_APP_URL, NEXT_PUBLIC_API_URL) before building on main",
  );
}
if (!existsSync(TARGET)) {
  throw new Error(`Missing ${TARGET}; run bun scripts/prepare-ci-env.mjs first`);
}

const overrides = new Map();
for (const line of SOURCE.split(/\r?\n/)) {
  const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line.trim());
  if (!match) continue;
  overrides.set(match[1], match[2]);
}

if (overrides.size === 0) {
  throw new Error("ENV_OVERRIDES did not contain any KEY=VALUE entries");
}

const required = ["BETTER_AUTH_URL", "NEXT_PUBLIC_APP_URL", "NEXT_PUBLIC_API_URL"];
for (const key of required) {
  if (!overrides.get(key)) {
    throw new Error(
      `ENV_OVERRIDES is missing ${key}; refusing to bake a production build without it`,
    );
  }
}

const applied = new Set();
const output = readFileSync(TARGET, "utf8")
  .split(/\r?\n/)
  .map((line) => {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(line);
    if (!match || !overrides.has(match[1])) return line;
    applied.add(match[1]);
    return `${match[1]}=${overrides.get(match[1])}`;
  });

for (const [key, value] of overrides) {
  if (applied.has(key)) continue;
  output.push(`${key}=${value}`);
}

writeFileSync(TARGET, output.join("\n"), "utf8");
console.info(`Applied ${overrides.size} production build overrides to ${TARGET}.`);
