import { defineChannel, POST, type AttachSessionFn } from "eve/channels";
import { routeAuth, verifyHttpBasic, withAuthChallenges, type AuthFn } from "eve/channels/auth";

/**
 * Internal session-fork route.
 *
 * The Next application owns authentication, admission, and ownership. It calls
 * this route over the private loopback with the shared proxy credential, then
 * claims the returned session for the visitor. The browser never reaches this
 * route, and `history` is never accepted from a browser request body: the
 * Next-side handler rebuilds it from the stored share snapshot.
 *
 * Trust boundary: the body-supplied principal is asserted by the holder of the
 * proxy credential, because the harness cannot query the application's
 * ownership tables. The route therefore binds each session id it creates to
 * that principal and rejects a later message for the same session from a
 * different principal. The binding is remembered in-process and, after a
 * restart, recovered from the session's own recorded `delivery.admitted`
 * event. A session with no recorded delivery and no remembered binding is
 * refused rather than trusted.
 */

const PROXY_USERNAME = "ghostinit-web-proxy";
const MAX_HISTORY_ENTRIES = 60;
const MAX_HISTORY_TEXT = 8_000;
const MAX_HISTORY_TOTAL = 60_000;
const MAX_TITLE = 200;
const MAX_MESSAGE = 64 * 1024;
const MAX_REQUEST_BYTES = 256 * 1024;
const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;
// The owner cache is per process. It is pruned by age and size, and a miss is
// resolved from the session stream instead of being trusted.
const FORK_OWNER_TTL_MS = 24 * 60 * 60_000;
const MAX_TRACKED_FORKS = 1_000;
const OWNER_SCAN_EVENT_LIMIT = 5_000;

interface ForkOwner {
  readonly principalId: string;
  readonly at: number;
}

const forkOwners = new Map<string, ForkOwner>();

function pruneForkOwners(now: number): void {
  for (const [sessionId, owner] of forkOwners) {
    if (now - owner.at > FORK_OWNER_TTL_MS) forkOwners.delete(sessionId);
  }
  while (forkOwners.size > MAX_TRACKED_FORKS) {
    const oldest = forkOwners.keys().next();
    if (oldest.done) break;
    forkOwners.delete(oldest.value);
  }
}

function rememberForkOwner(sessionId: string, principalId: string): void {
  const now = Date.now();
  pruneForkOwners(now);
  forkOwners.set(sessionId, { principalId, at: now });
}

function rememberedForkOwner(sessionId: string): string | undefined {
  const now = Date.now();
  pruneForkOwners(now);
  const owner = forkOwners.get(sessionId);
  if (!owner) return undefined;
  if (now - owner.at > FORK_OWNER_TTL_MS) {
    forkOwners.delete(sessionId);
    return undefined;
  }
  return owner.principalId;
}

/**
 * Recovers the principal that first delivered to a session from its durable
 * stream. Reading recorded history needs no owner check, and the first
 * admitted delivery is the identity the session was created for.
 */
async function discoverSessionOwner(
  session: ReturnType<AttachSessionFn>,
): Promise<string | undefined> {
  try {
    let seen = 0;
    for await (const event of session.stream({ follow: false })) {
      seen += 1;
      if (seen > OWNER_SCAN_EVENT_LIMIT) return undefined;
      if (event.type !== "delivery.admitted") continue;
      const principal = (event.data as { principal?: { id?: unknown } }).principal;
      if (typeof principal?.id === "string" && principal.id) return principal.id;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

type JsonObject = Record<string, unknown>;

interface ForwardedSessionAuth {
  readonly attributes: Readonly<Record<string, string>>;
  readonly authenticator: string;
  readonly issuer?: string;
  readonly principalId: string;
  readonly principalType: string;
}

interface ForkHistoryEntry {
  readonly id?: string;
  readonly role: "user" | "assistant";
  readonly text: string;
}

function configuredSecret(): string | null {
  const value = process.env.EVE_INTERNAL_AUTH_SECRET?.trim();
  if (!value || value.length < 32 || value.startsWith("REPLACE_WITH")) return null;
  return value;
}

const proxyAuth: AuthFn<Request> = withAuthChallenges(
  (request) => {
    const password = configuredSecret();
    if (!password) return null;
    const result = verifyHttpBasic(request.headers.get("authorization"), {
      username: PROXY_USERNAME,
      password,
    });
    if (!result.ok) return null;
    return { ...result.sessionAuth, principalType: "service" };
  },
  [{ scheme: "Basic", parameters: { realm: "ghostinit-eve", charset: "UTF-8" } }],
);

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function privateResponse(status: number, code: string, message: string): Response {
  return Response.json(
    { ok: false, code, error: message },
    {
      status,
      headers: {
        "Cache-Control": "private, no-store",
        Pragma: "no-cache",
        Vary: "Origin",
      },
    },
  );
}

async function readBoundedText(request: Request): Promise<string | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const length = Number(declared);
    if (!Number.isSafeInteger(length) || length < 0 || length > MAX_REQUEST_BYTES) return null;
  }
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      received += chunk.value.byteLength;
      if (received > MAX_REQUEST_BYTES) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
    return text;
  } finally {
    reader.releaseLock();
  }
}

async function readJson(request: Request): Promise<JsonObject | null> {
  if (request.headers.get("content-type")?.split(";", 1)[0]?.trim() !== "application/json") {
    return null;
  }
  // Check the declared length first, then read through a byte-capped stream:
  // request.text() would buffer an unbounded body before any size check.
  const source = await readBoundedText(request);
  if (source === null) return null;
  try {
    const value: unknown = JSON.parse(source);
    return isJsonObject(value) ? value : null;
  } catch {
    return null;
  }
}

function principalOf(value: unknown): ForwardedSessionAuth | null {
  if (!isJsonObject(value)) return null;
  const principalId = typeof value.principalId === "string" ? value.principalId.trim() : "";
  const principalType = typeof value.principalType === "string" ? value.principalType.trim() : "";
  const authenticator = typeof value.authenticator === "string" ? value.authenticator.trim() : "";
  if (
    !SESSION_ID_PATTERN.test(principalId) ||
    !principalType ||
    // The proxy forwards an identified caller; an anonymous principal would
    // let one body claim a session nobody owns.
    principalType === "anonymous" ||
    principalType.length > 64 ||
    !authenticator ||
    authenticator.length > 64
  ) {
    return null;
  }
  const attributes: Record<string, string> = {};
  if (isJsonObject(value.attributes)) {
    for (const [key, entry] of Object.entries(value.attributes)) {
      if (typeof entry !== "string" || !key || key.length > 64 || entry.length > 512) return null;
      if (key === "__proto__" || key === "constructor" || key === "prototype") return null;
      attributes[key] = entry;
    }
  }
  const issuer = typeof value.issuer === "string" ? value.issuer.trim() : "";
  return {
    attributes,
    authenticator,
    ...(issuer ? { issuer } : {}),
    principalId,
    principalType,
  };
}

function historyOf(value: unknown): ForkHistoryEntry[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_HISTORY_ENTRIES) {
    return null;
  }
  const history: ForkHistoryEntry[] = [];
  let total = 0;
  for (const entry of value) {
    if (!isJsonObject(entry)) return null;
    const role = entry.role;
    const text = typeof entry.text === "string" ? entry.text.trim() : "";
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    if ((role !== "user" && role !== "assistant") || !text || text.length > MAX_HISTORY_TEXT) {
      return null;
    }
    if (id && id.length > 128) return null;
    total += text.length;
    if (total > MAX_HISTORY_TOTAL) return null;
    history.push({ ...(id ? { id } : {}), role, text });
  }
  return history;
}

function titleOf(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().slice(0, MAX_TITLE);
  return trimmed || undefined;
}

function messageOf(value: unknown): string | null {
  const message = typeof value === "string" ? value.trim() : "";
  return message && message.length <= MAX_MESSAGE ? message : null;
}

export default defineChannel({
  routes: [
    POST("/internal/conversation-forks", async (request, { from }) => {
      const service = await routeAuth(request, proxyAuth);
      if (service instanceof Response) return service;

      const body = await readJson(request);
      if (!body) return privateResponse(400, "invalid_json", "Expected a JSON object.");
      const address = typeof body.address === "string" ? body.address.trim() : "";
      if (!SESSION_ID_PATTERN.test(address)) {
        return privateResponse(400, "invalid_address", "A valid fork address is required.");
      }
      const auth = principalOf(body.principal);
      if (!auth) return privateResponse(400, "invalid_principal", "A valid principal is required.");
      const history = historyOf(body.history);
      if (!history) return privateResponse(400, "invalid_history", "A valid history is required.");

      const title = titleOf(body.title);
      const { created, session } = await from(address).create({
        auth,
        history,
        ...(title ? { title } : {}),
      });
      if (!created) {
        return privateResponse(409, "fork_address_in_use", "The fork address is already bound.");
      }
      rememberForkOwner(session.id, auth.principalId);
      return Response.json(
        { ok: true, sessionId: session.id },
        { status: 201, headers: { "Cache-Control": "private, no-store" } },
      );
    }),

    POST(
      "/internal/conversation-forks/:sessionId/messages",
      async (request, { attachSession, params }) => {
        const service = await routeAuth(request, proxyAuth);
        if (service instanceof Response) return service;

        const sessionId = params.sessionId ?? "";
        if (!SESSION_ID_PATTERN.test(sessionId)) {
          return privateResponse(400, "invalid_session", "A valid session id is required.");
        }
        const body = await readJson(request);
        if (!body) return privateResponse(400, "invalid_json", "Expected a JSON object.");
        const auth = principalOf(body.principal);
        if (!auth) {
          return privateResponse(400, "invalid_principal", "A valid principal is required.");
        }
        const message = messageOf(body.message);
        if (!message)
          return privateResponse(400, "invalid_message", "A valid message is required.");

        const session = attachSession(sessionId);
        const owner = rememberedForkOwner(sessionId) ?? (await discoverSessionOwner(session));
        if (owner === undefined) {
          return privateResponse(
            409,
            "fork_owner_unknown",
            "The session has no recorded owner; create the fork again instead of attaching to it.",
          );
        }
        if (owner !== auth.principalId) {
          return privateResponse(
            403,
            "principal_mismatch",
            "The principal does not own this fork session.",
          );
        }
        await session.send(message, { auth });
        return Response.json(
          { ok: true, sessionId: session.id },
          { status: 202, headers: { "Cache-Control": "private, no-store" } },
        );
      },
    ),
  ],
});
