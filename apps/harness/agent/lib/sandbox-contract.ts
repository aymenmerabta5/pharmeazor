/**
 * The runtime contract the agent's sandbox exposes to every provider.
 *
 * The agent reads and analyses regulated documents, so it runs in a real
 * container with a Python runtime instead of a simulated shell. The sandbox
 * module in `agent/sandbox/sandbox.ts` provisions that runtime, and the tools
 * in `agent/tools/` call into it. Both sides share the constants below so the
 * contract has exactly one definition.
 */

/** The interpreter every provider exposes on `PATH`. */
export const SANDBOX_PYTHON = "python3";

/** The workspace path of the pinned Python requirements. */
export const SANDBOX_REQUIREMENTS_PATH = "requirements.txt";

/** The workspace seed of the sandbox-side document reader. */
export const SANDBOX_DOCUMENT_READER_SEED = "extract_document.py";

/**
 * The read-only absolute path of the document reader the tool executes.
 *
 * The workspace seed above is writable by the agent, so it is never executed.
 * The Dockerfile and the hosted preparation install this root-owned copy.
 */
export const SANDBOX_DOCUMENT_READER_PATH = "/opt/pharmeazor/extract_document.py";

/** One distribution the sandbox runtime provides and the module it imports. */
export interface SandboxPythonDistribution {
  /** The name pip installs. */
  readonly distribution: string;
  /** The name Python imports, which differs for `python-docx` and `pdfminer.six`. */
  readonly module: string;
}

/**
 * The Python distributions the sandbox runtime must provide.
 *
 * `pypdf` and `pdfminer` read PDFs, `docx` reads Word documents, and
 * `openpyxl` reads spreadsheets. Every distribution is pinned in
 * `agent/sandbox/workspace/requirements.txt`.
 */
export const SANDBOX_PYTHON_DISTRIBUTIONS: readonly SandboxPythonDistribution[] = [
  { distribution: "pypdf", module: "pypdf" },
  { distribution: "pdfminer.six", module: "pdfminer" },
  { distribution: "python-docx", module: "docx" },
  { distribution: "openpyxl", module: "openpyxl" },
];

/** The environment variable that carries the document path into the reader. */
export const SANDBOX_DOCUMENT_PATH_VARIABLE = "PHARMEAZOR_DOCUMENT_PATH";

/** The environment variable that caps the number of pages the reader reads. */
export const SANDBOX_MAX_PAGES_VARIABLE = "PHARMEAZOR_MAX_PAGES";

/** The environment variable that caps the number of characters the reader returns. */
export const SANDBOX_MAX_CHARACTERS_VARIABLE = "PHARMEAZOR_MAX_CHARACTERS";

/**
 * The character budget of one extraction when the caller does not set one.
 *
 * About 6,000 tokens of text. A document tool result competes with retrieved
 * passages and the conversation for the 131k-token window, so it is a slice of
 * the window, not a whole document dump. The reader keeps its own cap in sync
 * (`DEFAULT_MAX_CHARACTERS` in `workspace/extract_document.py`).
 */
export const SANDBOX_DEFAULT_MAX_CHARACTERS = 24_000;

/**
 * The largest character budget one extraction may request.
 *
 * About 12,000 tokens: a fifth of the model window at most, so even a maximal
 * extraction leaves room for the answer and the rest of the turn.
 */
export const SANDBOX_MAX_CHARACTERS_LIMIT = 48_000;

/** The total extracted text one turn may return across all its extract calls. */
export const SANDBOX_TURN_CHARACTER_BUDGET = 48_000;

/** The largest page count one extraction may request. */
export const SANDBOX_MAX_PAGES_LIMIT = 2_000;

/** The longest document path the tool accepts. */
export const SANDBOX_MAX_PATH_CHARACTERS = 4_096;

/**
 * Where Eve stages the files that reach the agent, relative to the workspace.
 *
 * Every file attached to a user message is copied here as
 * `<hash>/<original name>` before the first model step, and the agent can open
 * it with `read_file` or `bash`. See Eve's sandbox "Inbound attachments".
 */
export const SANDBOX_ATTACHMENTS_DIRECTORY = ".eve/attachments";

/** The workspace directory the uploaded files are mirrored into. */
export const SANDBOX_UPLOADS_DIRECTORY = "pharmeazor_uploads";

/** The manifest that lists every mirrored upload with its checksum and size. */
export const SANDBOX_UPLOADS_MANIFEST = `${SANDBOX_UPLOADS_DIRECTORY}/manifest.jsonl`;
