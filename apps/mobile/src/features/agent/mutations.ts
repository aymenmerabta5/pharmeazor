import { Platform } from "react-native";
import { mobileRouteHeaders, resolveMobileApiBaseUrl } from "@/lib/api-base-url";
import {
  eveClient,
  type EveInvokeOptions,
  type EveMessageContent,
  type EveSessionCursor,
} from "@/lib/eve-client";
import {
  AGENT_ATTACHMENT_PICKER_TYPES,
  attachmentAssetName,
  bytesToBase64,
  type AgentAttachment,
  type AgentAttachmentAsset,
  type AgentConversationSummary,
  type AgentShareSummary,
  type AgentShareTranscriptEntry,
} from "./model";

export function invokeAgent(
  message: EveMessageContent,
  session: EveSessionCursor | null,
  options: EveInvokeOptions,
) {
  return eveClient.invoke(message, session, options);
}
export type { EveSessionCursor } from "@/lib/eve-client";

/** A failed share request, carrying the server's code and status. */
export class AgentShareRequestError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code);
    this.name = "AgentShareRequestError";
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseShare(value: unknown): AgentShareSummary | null {
  if (!isObject(value)) return null;
  const id = typeof value.id === "string" ? value.id : null;
  const token = typeof value.token === "string" ? value.token : null;
  const url = typeof value.url === "string" ? value.url : null;
  const title = typeof value.title === "string" ? value.title : null;
  const eveSessionId = typeof value.eveSessionId === "string" ? value.eveSessionId : null;
  const createdAt = typeof value.createdAt === "string" ? value.createdAt : null;
  return id && token && url !== null && title !== null && eveSessionId && createdAt
    ? { id, token, url, title, eveSessionId, createdAt }
    : null;
}

async function shareError(response: Response): Promise<AgentShareRequestError> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    /* A proxy or transport failure has no JSON body. */
  }
  const code = isObject(body) && typeof body.code === "string" ? body.code : "share_failed";
  return new AgentShareRequestError(code, response.status);
}

/**
 * Headers for the agent route handlers (shares and conversations).
 *
 * Native fetch has no browser origin, so the device asserts the configured
 * application origin exactly like the Eve transport does. The route applies the
 * same trusted-origin boundary to both clients.
 */
async function routeHeaders(json: boolean): Promise<Record<string, string>> {
  const headers = await mobileRouteHeaders();
  if (Platform.OS !== "web") {
    headers.Origin = resolveMobileApiBaseUrl();
    headers["Sec-Fetch-Site"] = "same-origin";
  }
  if (json) headers["Content-Type"] = "application/json";
  return headers;
}

/** The public link a reader can open in a browser. */
export function absoluteShareUrl(share: AgentShareSummary): string {
  try {
    return new URL(
      share.url || `/share/${encodeURIComponent(share.token)}`,
      resolveMobileApiBaseUrl(),
    ).toString();
  } catch {
    return `${resolveMobileApiBaseUrl()}/share/${encodeURIComponent(share.token)}`;
  }
}

/** Stores a read-only snapshot and returns the link the owner can share. */
export async function createAgentConversationShare(input: {
  readonly eveSessionId: string;
  readonly transcript: readonly AgentShareTranscriptEntry[];
  readonly signal?: AbortSignal;
}): Promise<AgentShareSummary> {
  const response = await fetch(`${resolveMobileApiBaseUrl()}/api/agent/shares`, {
    method: "POST",
    headers: await routeHeaders(true),
    body: JSON.stringify({
      eveSessionId: input.eveSessionId,
      transcript: input.transcript,
    }),
    credentials: "include",
    signal: input.signal,
    cache: "no-store",
  });
  if (!response.ok) throw await shareError(response);
  const body: unknown = await response.json();
  const share = isObject(body) ? parseShare(body.share) : null;
  if (!share) throw new AgentShareRequestError("invalid_share_response", 502);
  return share;
}

/** The owner's active shared links, newest first. */
export async function listAgentConversationShares(
  signal?: AbortSignal,
): Promise<readonly AgentShareSummary[]> {
  const response = await fetch(`${resolveMobileApiBaseUrl()}/api/agent/shares`, {
    headers: await routeHeaders(false),
    credentials: "include",
    signal,
    cache: "no-store",
  });
  if (!response.ok) throw await shareError(response);
  const body: unknown = await response.json();
  const source = isObject(body) ? body.shares : null;
  if (!Array.isArray(source)) throw new AgentShareRequestError("invalid_share_response", 502);
  return source.flatMap((entry) => {
    const share = parseShare(entry);
    return share ? [share] : [];
  });
}

/** Revokes one link, which stops working immediately. */
export async function revokeAgentConversationShare(
  shareId: string,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch(
    `${resolveMobileApiBaseUrl()}/api/agent/shares?id=${encodeURIComponent(shareId)}`,
    {
      method: "DELETE",
      headers: await routeHeaders(false),
      credentials: "include",
      signal,
      cache: "no-store",
    },
  );
  if (!response.ok) throw await shareError(response);
}

/** A failed conversation-history request, carrying the status that failed. */
export class AgentConversationRequestError extends Error {
  constructor(readonly status: number) {
    super(`The conversation request failed with ${status}.`);
    this.name = "AgentConversationRequestError";
  }
}

function parseConversation(value: unknown): AgentConversationSummary | null {
  if (!isObject(value)) return null;
  const id = typeof value.id === "string" ? value.id : null;
  const title = typeof value.title === "string" ? value.title : null;
  const updatedAt = typeof value.updatedAt === "string" ? value.updatedAt : null;
  return id && updatedAt ? { id, title, updatedAt } : null;
}

const conversationsUrl = (): string => `${resolveMobileApiBaseUrl()}/api/agent/conversations`;

/** The owner's titled conversations, newest activity first. */
export async function listAgentConversations(
  signal?: AbortSignal,
): Promise<readonly AgentConversationSummary[]> {
  const response = await fetch(conversationsUrl(), {
    headers: await routeHeaders(false),
    credentials: "include",
    signal,
    cache: "no-store",
  });
  if (!response.ok) throw new AgentConversationRequestError(response.status);
  const body: unknown = await response.json();
  const source = isObject(body) ? body.conversations : null;
  if (!Array.isArray(source)) throw new AgentConversationRequestError(502);
  return source.flatMap((entry) => {
    const conversation = parseConversation(entry);
    return conversation ? [conversation] : [];
  });
}

/**
 * Asks the server to generate and persist the title for a freshly created
 * session. Failure is not fatal: the first prompt already labels the history.
 */
export async function requestAgentConversationTitle(input: {
  readonly eveSessionId: string;
  readonly prompt: string;
  readonly signal?: AbortSignal;
}): Promise<AgentConversationSummary | null> {
  const response = await fetch(conversationsUrl(), {
    method: "POST",
    headers: await routeHeaders(true),
    body: JSON.stringify({ eveSessionId: input.eveSessionId, prompt: input.prompt }),
    credentials: "include",
    signal: input.signal,
    cache: "no-store",
  });
  if (!response.ok) return null;
  const body: unknown = await response.json();
  return isObject(body) ? parseConversation(body.conversation) : null;
}

/**
 * Read one staged file as base64. The picker already read the bytes on web;
 * native files go through expo-file-system, and anything else (a blob or http
 * uri on Expo web) is fetched. The picker modules are imported lazily so the
 * pure staging rules in `model.ts` stay importable without a native runtime.
 */
export async function readAttachmentBase64(item: AgentAttachment): Promise<string> {
  if (item.base64) return item.base64;
  if (!item.uri) throw new Error("The file could not be read.");
  if (/^(?:file|content|ph|assets-library|cache|document):/i.test(item.uri)) {
    const { File } = await import("expo-file-system");
    return await new File(item.uri).base64();
  }
  const response = await fetch(item.uri);
  if (!response.ok) throw new Error("The file could not be read.");
  return bytesToBase64(new Uint8Array(await response.arrayBuffer()));
}

/**
 * Open the system picker for the composer's file types and normalize its
 * assets. Null means nothing was staged: the picker was cancelled or is
 * unavailable, which the composer treats like the web input clearing itself
 * after a cancelled selection.
 */
export async function pickAttachmentAssets(): Promise<readonly AgentAttachmentAsset[] | null> {
  try {
    const DocumentPicker = await import("expo-document-picker");
    const result = await DocumentPicker.getDocumentAsync({
      type: AGENT_ATTACHMENT_PICKER_TYPES,
      multiple: true,
      // Native copies land in the cache directory, which expo-file-system
      // reads back at send time; web keeps its base64 asset field.
      copyToCacheDirectory: true,
    });
    if (result.canceled || !result.assets) return null;
    // A picker may omit the size; the file object knows it on native.
    let FileClass: typeof import("expo-file-system").File | null = null;
    return await Promise.all(
      result.assets.map(async (asset) => {
        let size = asset.size;
        if (typeof size !== "number" && asset.uri) {
          try {
            FileClass ??= (await import("expo-file-system")).File;
            size = new FileClass(asset.uri).size;
          } catch {
            size = undefined;
          }
        }
        return {
          name: attachmentAssetName(asset),
          uri: asset.uri,
          size,
          mimeType: asset.mimeType,
          base64: asset.base64,
        } satisfies AgentAttachmentAsset;
      }),
    );
  } catch {
    return null;
  }
}

/** Revokes every link the owner has. Returns how many were removed. */
export async function revokeAllAgentConversationShares(signal?: AbortSignal): Promise<number> {
  const response = await fetch(`${resolveMobileApiBaseUrl()}/api/agent/shares?all=true`, {
    method: "DELETE",
    headers: await routeHeaders(false),
    credentials: "include",
    signal,
    cache: "no-store",
  });
  if (!response.ok) throw await shareError(response);
  const body: unknown = await response.json();
  return isObject(body) && typeof body.deleted === "number" ? body.deleted : 0;
}
