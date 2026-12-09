import { BodyLimitPlugin, RPCHandler } from "@orpc/server/fetch";
import {
  appRouter,
  applyApiContextResponseHeaders,
  createContext,
  rejectUnsafeOrpcRequest,
} from "@repo/api";
import { after } from "next/server";
import {
  MAX_STANDARD_BODY_BYTES,
  MAX_STORAGE_UPLOAD_BODY_BYTES,
  acquireStorageUploadAdmission,
  isStorageUploadRequest,
  isUnauthenticatedStorageUpload,
  storageUploadActorId,
} from "@/server/storage-upload-admission";

function toStandardApiRequest(request: Request): Request {
  const body = request.body;
  const init: RequestInit & { duplex?: "half" } = {
    method: request.method,
    headers: request.headers,
    body,
    signal: request.signal,
  };
  // Node requires duplex for stream bodies. Keep the original stream unconsumed.
  if (body !== null) init.duplex = "half";
  return new Request(request.url, init);
}

// The large-body handler is only selected for the storage-upload procedures;
// every other RPC call keeps a smaller in-memory buffer.
const standardRpcHandler = new RPCHandler(appRouter, {
  plugins: [new BodyLimitPlugin({ maxBodySize: MAX_STANDARD_BODY_BYTES })],
});
const storageUploadRpcHandler = new RPCHandler(appRouter, {
  plugins: [new BodyLimitPlugin({ maxBodySize: MAX_STORAGE_UPLOAD_BODY_BYTES })],
});

async function handle(request: Request): Promise<Response> {
  const requestBoundaryRejection = rejectUnsafeOrpcRequest(request);
  if (requestBoundaryRejection) return requestBoundaryRejection;
  const context = await createContext(request.headers);
  if (isUnauthenticatedStorageUpload(request, context)) {
    return Response.json({ error: "Authentication is required" }, { status: 401 });
  }
  const storageUploadActor = isStorageUploadRequest(request) ? storageUploadActorId(context) : null;
  const releaseStorageUploadAdmission = storageUploadActor
    ? acquireStorageUploadAdmission(storageUploadActor)
    : undefined;
  if (storageUploadActor && !releaseStorageUploadAdmission) {
    return Response.json({ error: "Upload capacity is temporarily exhausted" }, { status: 429 });
  }
  const rpcHandler = storageUploadActor ? storageUploadRpcHandler : standardRpcHandler;
  try {
    const rpcResult = await rpcHandler.handle(toStandardApiRequest(request), {
      prefix: "/api/rpc",
      context,
    });
    if (rpcResult.matched) {
      const response = applyApiContextResponseHeaders(rpcResult.response, context);
      response.headers.set("X-Content-Type-Options", "nosniff");
      response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
      after(() => {
        /* analytics after response */
      });
      return response;
    }
    return new Response("Not found", { status: 404 });
  } finally {
    releaseStorageUploadAdmission?.();
  }
}
export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
