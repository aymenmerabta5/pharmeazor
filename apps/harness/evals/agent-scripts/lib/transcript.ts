import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Transcript recorder for the end-to-end agent scripts.
 *
 * A transcript is written from inside the eval, after the turn settles, from
 * the data the eval runner actually recorded (`turn.toolCalls` and the
 * `call.settled` events). Nothing is reconstructed by hand: a tool call's
 * arguments and result are copied verbatim, and a component that was not
 * exercised is named as such instead of being implied.
 *
 * `AGENT_SCRIPTS_MODE=real` runs the script against the real tools (no eve
 * tool stubs). The default mode uses `t.session({ stubs })`, which Eve 1.0.1
 * permits only for a caller granted `allowToolStubs` - see
 * `docs/agent-scripts.md`.
 */

export const REAL_TOOLS = process.env.AGENT_SCRIPTS_MODE === "real";

/**
 * Transcript output directory.
 *
 * `eve eval` runs from the agent root (`apps/harness`), and the compiled eval
 * bundle lives in a temporary server directory that is deleted after the run,
 * so the location is resolved from the working directory, not from
 * `import.meta.url`. `AGENT_SCRIPTS_OUTPUT` overrides it for another layout.
 */
const TRANSCRIPT_DIRECTORY =
  process.env.AGENT_SCRIPTS_OUTPUT ??
  resolve(process.cwd(), "../../tooling/agent-scripts/transcripts");

/** The subset of a settled tool call the transcript needs. */
export interface RecordedToolCall {
  readonly callId: string;
  readonly name: string;
  readonly input: Record<string, unknown>;
  readonly output: unknown;
  readonly status: string;
  readonly turnIndex: number;
}

/** The subset of a recorded eve event the transcript needs. */
export interface RecordedEvent {
  readonly type: string;
  readonly data?: unknown;
}

/** The subset of an eval turn the transcript needs. */
export interface RecordedTurn {
  readonly reply: string | undefined;
  readonly toolCalls: readonly RecordedToolCall[];
  readonly events: readonly RecordedEvent[];
  readonly sessionId: string;
}

export interface TranscriptOptions {
  /** Eval id, also the transcript file name. */
  readonly id: string;
  /** Short human title. */
  readonly title: string;
  /** Authoring file, relative to the repository root. */
  readonly script: string;
  /** The message sent to the agent, verbatim. */
  readonly prompt: string;
  /** What each tool stub answers in stub mode; empty when nothing is stubbed. */
  readonly stubs: readonly string[];
  /** External components this environment could not reach, with the observed reason. */
  readonly unavailable: readonly string[];
  /** The turn that was recorded. */
  readonly turn: RecordedTurn;
}

function json(value: unknown): string {
  if (value === undefined) return "(not recorded inline)";
  return JSON.stringify(value, null, 2) ?? String(value);
}

/** The `call.settled` outcome and error for one call id, when recorded. */
function settledDetail(
  events: readonly RecordedEvent[],
  callId: string,
): { outcome?: string; error?: string } | undefined {
  for (const event of events) {
    if (event.type !== "call.settled") continue;
    const data = event.data as { callId?: unknown; outcome?: unknown; error?: unknown } | undefined;
    if (data?.callId !== callId) continue;
    const error =
      typeof data.error === "object" && data.error !== null
        ? (Reflect.get(data.error, "message") ?? JSON.stringify(data.error))
        : data.error;
    return {
      ...(typeof data.outcome === "string" ? { outcome: data.outcome } : {}),
      ...(typeof error === "string" ? { error } : {}),
    };
  }
  return undefined;
}

/**
 * Renders and writes one transcript. Re-running a script overwrites its
 * transcript with the new run, which is why the header carries the date.
 */
export function writeTranscript(options: TranscriptOptions): string {
  const { turn } = options;
  const lines: string[] = [];

  lines.push(`# Agent script transcript - ${options.title}`, "");
  lines.push(`- Script: \`${options.id}\` (\`${options.script}\`)`);
  lines.push(`- Recorded: ${new Date().toISOString()}`);
  lines.push(`- Session: \`${turn.sessionId}\``);
  lines.push(`- Mode: ${REAL_TOOLS ? "real tools (no tool stubs)" : "stubbed tool boundary"}`);
  lines.push(
    `- Model: provider \`${process.env.AGENT_MODEL_PROVIDER ?? "(default)"}\`, id ` +
      `\`${process.env.AGENT_MODEL_ID ?? "(provider default)"}\` (credentials never printed)`,
  );
  lines.push("");
  lines.push("## Prompt (verbatim)", "", "```text", options.prompt, "```", "");

  lines.push("## Scope: what is real and what is stubbed", "");
  lines.push("REAL in this run:");
  lines.push("- the model's planning, tool choice, argument construction and final answer;");
  lines.push(
    "- the Eve agent loop, tool input validation, the citation guard and answer assembly;",
  );
  if (REAL_TOOLS) {
    lines.push(
      "- every tool's own `execute`: principal resolution from the session, the signed " +
        "internal envelope, the HTTP call to the running application and the application route.",
    );
  } else {
    lines.push("- the same loop and model, with the tool responses below supplied by eve stubs.");
  }
  lines.push("");
  lines.push("STUBBED in this run:");
  if (options.stubs.length === 0) {
    lines.push("- nothing: each tool call executed its real implementation.");
  } else {
    for (const stub of options.stubs) lines.push(`- ${stub}`);
  }
  lines.push("");
  lines.push("NOT EXERCISED / UNAVAILABLE in this environment:");
  if (options.unavailable.length === 0) {
    lines.push(
      REAL_TOOLS
        ? "- nothing reported."
        : "- the application routes, database, embedding service and sandbox: the tool " +
            "responses come from stubs, so no tool implementation ran.",
    );
  } else for (const entry of options.unavailable) lines.push(`- ${entry}`);
  lines.push("");

  lines.push("## Tool calls (verbatim, in order)", "");
  if (turn.toolCalls.length === 0) lines.push("(no tool call was requested)");
  turn.toolCalls.forEach((call, index) => {
    const settled = settledDetail(turn.events, call.callId);
    lines.push(`### ${index + 1}. \`${call.name}\` - ${call.status}`);
    lines.push("");
    lines.push(`- callId: \`${call.callId}\` (turn ${call.turnIndex})`);
    if (settled?.outcome) lines.push(`- settled outcome: \`${settled.outcome}\``);
    if (settled?.error) lines.push(`- error: \`${settled.error}\``);
    lines.push("- arguments:");
    lines.push("```json", json(call.input), "```");
    lines.push("- result:");
    lines.push("```json", json(call.output), "```");
    lines.push("");
  });

  lines.push("## Final reply", "", "```text", turn.reply ?? "(no reply recorded)", "```", "");
  lines.push(
    "---",
    "Generated by the eval from the recorded turn. Re-running the script replaces this file.",
    "",
  );

  const content = lines.join("\n");
  mkdirSync(TRANSCRIPT_DIRECTORY, { recursive: true });
  const path = resolve(TRANSCRIPT_DIRECTORY, `${options.id}.md`);
  writeFileSync(path, content, "utf8");
  return path;
}
