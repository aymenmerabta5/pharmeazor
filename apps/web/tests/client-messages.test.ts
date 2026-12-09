import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CLIENT_MESSAGE_NAMESPACES } from "../src/i18n/client-messages";

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

function isClientModule(source: string): boolean {
  return /^\s*["']use client["']/m.test(source);
}

function usedNamespaces(source: string): string[] {
  const namespaces = new Set<string>();
  for (const match of source.matchAll(/useSurfaceTranslations\(\s*["']([A-Za-z]+)["']/g)) {
    if (match[1]) namespaces.add(match[1]);
  }
  for (const match of source.matchAll(/useTranslations\(\s*["']([A-Za-z]+)["']/g)) {
    if (match[1]) namespaces.add(match[1]);
  }
  return [...namespaces];
}

describe("client message namespaces", () => {
  it("includes every namespace a client component reads", () => {
    const declared = new Set<string>(CLIENT_MESSAGE_NAMESPACES);
    const missing: string[] = [];
    for (const file of sourceFiles(join(import.meta.dir, "..", "src"))) {
      const source = readFileSync(file, "utf8");
      if (!isClientModule(source)) continue;
      for (const namespace of usedNamespaces(source)) {
        if (!declared.has(namespace)) missing.push(`${namespace} (${file})`);
      }
    }
    // A missing namespace is not a type error: the client just renders the
    // message key. Failing here keeps the filtered provider honest.
    expect(missing).toEqual([]);
  });
});
