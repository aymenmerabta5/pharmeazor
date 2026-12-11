import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const instructions = readFileSync(new URL("../agent/instructions.md", import.meta.url), "utf8");

const harnessRoot = fileURLToPath(new URL("..", import.meta.url));

/**
 * Locate the eve CLI through the installed dependency, wherever the workspace
 * hoisted it. Discovery must be observed from the real CLI, not inferred from
 * the presence of a file.
 */
function resolveEveCli(): string {
  const candidates = [
    new URL("../node_modules/eve/package.json", import.meta.url),
    new URL("../../../node_modules/eve/package.json", import.meta.url),
  ];
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    const manifest = JSON.parse(readFileSync(candidate, "utf8")) as {
      bin?: string | Record<string, string>;
    };
    const bin = typeof manifest.bin === "string" ? manifest.bin : manifest.bin?.eve;
    if (bin) return fileURLToPath(new URL(bin, candidate));
  }
  throw new Error("The eve CLI is not installed for the harness");
}

/** The tools eve actually discovers in `agent/tools/`, as the compiled agent sees them. */
function discoveredToolNames(): string[] {
  const result = Bun.spawnSync([process.execPath, resolveEveCli(), "info", "--json"], {
    cwd: harnessRoot,
    timeout: 60_000,
  });
  if (result.exitCode !== 0) {
    throw new Error(`eve info failed: ${result.stderr.toString()}`);
  }
  const info = JSON.parse(result.stdout.toString()) as { tools?: string[] };
  return info.tools ?? [];
}

/**
 * The two production tools are only wired if eve discovers them and the model
 * is told when to call them, how to present them, and what they cannot
 * conclude. The imposed four-part answer format and safety rules stay.
 */
describe("production tool wiring", () => {
  it(
    "discovers both production tools from the real agent filesystem",
    () => {
      const tools = discoveredToolNames();
      expect(tools).toContain("find_equivalent_products");
      expect(tools).toContain("patient_precautions");
    },
    // The real eve CLI takes ~30 s cold; the default 5 s budget is too small.
    120_000,
  );

  it("documents the equivalent-products tool and its non-clinical boundary", () => {
    expect(instructions).toContain("find_equivalent_products");
    expect(instructions).toContain("not therapeutic equivalence");
    expect(instructions).toContain("ask which product the user means");
    expect(instructions).toContain("withdrawn");
  });

  it("documents the bounded patient-context tool and its limits", () => {
    expect(instructions).toContain("patient_precautions");
    expect(instructions).toContain("cannotConclude");
    expect(instructions).toContain("unanswered, not cleared");
    expect(instructions).toContain("never extrapolated");
    expect(instructions).toContain("never infer a pregnancy");
  });

  it("keeps the imposed answer format and the no-prescribe rule", () => {
    const markers = [
      "**(a) Short answer.**",
      "**(b) Explanation.**",
      "**(c) Sources.**",
      "**(d) Confidence and limits.**",
    ].map((marker) => instructions.indexOf(marker));

    for (const position of markers) expect(position).toBeGreaterThanOrEqual(0);
    expect([...markers].sort((left, right) => left - right)).toEqual(markers);
    expect(instructions).toContain("You never prescribe and never diagnose.");
  });
});
