import { defineSandbox, type SandboxSession } from "eve/sandbox";
import { DockerSandbox } from "eve/sandbox/docker";
import { VercelSandbox } from "eve/sandbox/vercel";

import {
  SANDBOX_DOCUMENT_READER_PATH,
  SANDBOX_DOCUMENT_READER_SEED,
  SANDBOX_PYTHON,
  SANDBOX_PYTHON_DISTRIBUTIONS,
  SANDBOX_REQUIREMENTS_PATH,
  SANDBOX_UPLOADS_DIRECTORY,
} from "../lib/sandbox-contract.ts";

/**
 * The sandbox of the pharmeazor agent.
 *
 * The agent reads and analyses regulated documents, so it needs a real Python
 * runtime rather than a simulated shell. Every provider therefore exposes the
 * same contract:
 *
 * - `python3` on `PATH` imports the distributions pinned in
 *   `workspace/requirements.txt`.
 * - The workspace is seeded with those requirements and with the sandbox-side
 *   document reader the `extract_document` tool calls.
 * - The reader is also installed at the read-only absolute path
 *   `SANDBOX_DOCUMENT_READER_PATH`, and the tool executes that copy, never the
 *   writable workspace seed.
 *
 * The Docker provider bakes both into the image built from `Dockerfile`. The
 * hosted provider installs them while it prepares the template snapshot.
 *
 * The provider is selected by the deployment target, not by the host that
 * happens to run the build. Vercel build containers and Vercel functions both
 * set `VERCEL`, and every other target runs the agent beside a Docker daemon.
 * The prepared template records the choice, so a session always resumes on the
 * provider that created it.
 */

/** The virtual environment the hosted provider installs the pinned packages in. */
const HOSTED_VIRTUAL_ENVIRONMENT = "/opt/pharmeazor/venv";

/** The profile fragment that puts the hosted virtual environment on `PATH`. */
const HOSTED_PROFILE_PATH = "/etc/profile.d/pharmeazor-python.sh";

/** The directory that holds the root-owned runtime files. */
const HOSTED_RUNTIME_DIRECTORY = "/opt/pharmeazor";

/** The path of the script that reports the installed distributions. */
const RUNTIME_PROBE_PATH = "/tmp/pharmeazor-probe-python-runtime.py";

/**
 * Reports the Python modules the sandbox runtime provides.
 *
 * The script writes its result as JSON on stdout and never fails: an
 * unreadable module is reported as `false` instead of raising.
 */
const RUNTIME_PROBE_SOURCE = [
  "import importlib",
  "import json",
  "import os",
  "import sys",
  "",
  "modules = json.loads(os.environ['PHARMEAZOR_PYTHON_MODULES'])",
  "available = {}",
  "for name in modules:",
  "    try:",
  "        importlib.import_module(name)",
  "        available[name] = True",
  "    except Exception:",
  "        available[name] = False",
  "sys.stdout.write(json.dumps(available))",
].join("\n");

/**
 * Lists the distributions the runtime is missing.
 *
 * A probe that cannot run at all reports every module as missing, so the
 * caller's install step is retried instead of being skipped on a broken
 * interpreter.
 */
async function missingPythonModules(sandbox: SandboxSession): Promise<string[]> {
  const everyModule = SANDBOX_PYTHON_DISTRIBUTIONS.map((entry) => entry.module);
  try {
    await sandbox.writeTextFile({ path: RUNTIME_PROBE_PATH, content: RUNTIME_PROBE_SOURCE });
    const result = await sandbox.run({
      command: `${SANDBOX_PYTHON} ${RUNTIME_PROBE_PATH}`,
      env: { PHARMEAZOR_PYTHON_MODULES: JSON.stringify(everyModule) },
    });
    if (result.exitCode !== 0) return everyModule;
    const available = JSON.parse(result.stdout) as Record<string, boolean>;
    return SANDBOX_PYTHON_DISTRIBUTIONS.filter((entry) => available[entry.module] !== true).map(
      (entry) => entry.module,
    );
  } catch {
    return everyModule;
  }
}

/**
 * Fails the sandbox preparation when the runtime does not satisfy the
 * contract.
 *
 * A provider that silently starts without the pinned libraries would move the
 * failure into a later turn, where the agent cannot tell a missing library
 * from a broken document.
 */
async function verifyPythonRuntime(sandbox: SandboxSession): Promise<void> {
  const missing = await missingPythonModules(sandbox);
  if (missing.length > 0) {
    throw new Error(
      `The sandbox Python runtime is missing ${missing.join(", ")}. ` +
        "Rebuild the sandbox environment from agent/sandbox/Dockerfile.",
    );
  }
}

/**
 * Runs a sandbox command and turns a failure into an error.
 *
 * `run()` reports a non-zero exit code instead of throwing, so a setup step
 * that fails would otherwise be reported as a successful preparation.
 */
async function runOrThrow(sandbox: SandboxSession, command: string): Promise<void> {
  const result = await sandbox.run({ command });
  if (result.exitCode !== 0) {
    const output = result.stderr.trim() || result.stdout.trim();
    throw new Error(`The sandbox command "${command}" failed: ${output}`);
  }
}

/**
 * Installs the document reader at the read-only path the tool executes.
 *
 * The workspace copy is writable by the agent, so executing it by name would
 * let a compromised or prompt-injected turn replace the reader. This copy is
 * root-owned and not writable, and the tool never runs the workspace seed.
 */
async function installHostedDocumentReader(sandbox: SandboxSession): Promise<void> {
  await runOrThrow(
    sandbox,
    `sudo install --directory --mode 0755 --owner root --group root ${HOSTED_RUNTIME_DIRECTORY}`,
  );
  await runOrThrow(
    sandbox,
    `sudo install --mode 0555 --owner root --group root ${SANDBOX_DOCUMENT_READER_SEED} ${SANDBOX_DOCUMENT_READER_PATH}`,
  );
  await runOrThrow(sandbox, `test -r ${SANDBOX_DOCUMENT_READER_PATH}`);
}

/**
 * Prepares the hosted sandbox runtime.
 *
 * The hosted base image ships Python without `pip`, and its system Python
 * refuses to install packages, so the pinned distributions go into a virtual
 * environment. A profile fragment puts that environment on `PATH` for every
 * login shell, which is how eve runs commands.
 *
 * The install is idempotent: a template rebuild that already has the runtime
 * skips apt and pip instead of repeating the network work on every prepare.
 * eve captures `prepare` in the reusable template (a snapshot on Vercel, an
 * image on Docker) and every session starts from that template, so this is not
 * per-turn or per-session work. Baking the hosted runtime into a custom base
 * image would remove the prepare step entirely, but that image does not exist
 * in this repository yet; the probe keeps rebuilds cheap until it does.
 *
 * Residual risk: the hosted base image gives the runtime user passwordless
 * `sudo`, and eve exposes no option to revoke it, so the model's bash tool can
 * still become root inside the sandbox. Hardening the reader to a root-owned
 * copy raises the bar but does not remove that capability. Verify the residual
 * state from a session with `sudo -n true` (it should be treated as expected
 * today) and plan to remove the sudo grant from the template once the base
 * image contract is confirmed against a pinned image.
 */
async function prepareHostedPythonRuntime(sandbox: SandboxSession): Promise<void> {
  if ((await missingPythonModules(sandbox)).length > 0) {
    await runOrThrow(sandbox, "sudo apt-get update");
    await runOrThrow(sandbox, "sudo apt-get install --yes python3-venv");
    await runOrThrow(sandbox, `sudo ${SANDBOX_PYTHON} -m venv ${HOSTED_VIRTUAL_ENVIRONMENT}`);
    await runOrThrow(
      sandbox,
      `sudo ${HOSTED_VIRTUAL_ENVIRONMENT}/bin/pip install --no-cache-dir --requirement ${SANDBOX_REQUIREMENTS_PATH}`,
    );
    await runOrThrow(
      sandbox,
      `printf '%s\\n' 'export PATH=${HOSTED_VIRTUAL_ENVIRONMENT}/bin:$PATH' | sudo tee ${HOSTED_PROFILE_PATH} > /dev/null`,
    );
  }
  await installHostedDocumentReader(sandbox);
  await verifyPythonRuntime(sandbox);
}

/**
 * The environment the agent runs in.
 *
 * The Docker environment uses the image built from `agent/sandbox/Dockerfile`.
 * The hosted environment starts from the provider's base image and installs
 * the same pinned runtime while it prepares the template.
 *
 * Live sandboxes have no network. Document extraction reads local files, the
 * retrieval and registry tools call the application from the harness process
 * rather than the sandbox, and nothing in the sandbox needs egress. Denying it
 * keeps a prompt-injected document from fetching a payload or exfiltrating
 * content. The policy applies to the live session only: template preparation
 * runs before the session and keeps the network access apt and pip need.
 */
export const environment = process.env.VERCEL?.trim()
  ? VercelSandbox.environment({ prepare: prepareHostedPythonRuntime })
  : DockerSandbox.dockerfile({ prepare: verifyPythonRuntime });

export default defineSandbox(async () => {
  const sandbox = await environment.open({ networkPolicy: "deny-all" });
  // The upload mirror runs on every turn; creating the directory here keeps it
  // present (and named in the workspace listing) before the first upload.
  await runOrThrow(sandbox, `mkdir -p ${SANDBOX_UPLOADS_DIRECTORY}`);
  return sandbox;
});
