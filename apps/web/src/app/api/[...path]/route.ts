import "server-only";
import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { BodyLimitPlugin } from "@orpc/server/fetch";
import {
  appRouter,
  applyApiContextResponseHeaders,
  createContext,
  rejectUnsafeOrpcRequest,
} from "@repo/api";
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
// every other API call keeps a smaller in-memory buffer.
const standardOpenApiHandler = new OpenAPIHandler(appRouter, {
  plugins: [new BodyLimitPlugin({ maxBodySize: MAX_STANDARD_BODY_BYTES })],
});
const storageUploadOpenApiHandler = new OpenAPIHandler(appRouter, {
  plugins: [new BodyLimitPlugin({ maxBodySize: MAX_STORAGE_UPLOAD_BODY_BYTES })],
});

async function handleOpenApiOperation(request: Request): Promise<Response> {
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
  const openApiHandler = storageUploadActor ? storageUploadOpenApiHandler : standardOpenApiHandler;

  try {
    const result = await openApiHandler.handle(toStandardApiRequest(request), { context });
    if (!result.matched) return new Response("Not found", { status: 404 });
    const response = applyApiContextResponseHeaders(result.response, context);
    response.headers.set("X-Content-Type-Options", "nosniff");
    response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    return response;
  } finally {
    releaseStorageUploadAdmission?.();
  }
}

export const GET = handleOpenApiOperation;
export const POST = handleOpenApiOperation;
export const PUT = handleOpenApiOperation;
export const PATCH = handleOpenApiOperation;
export const DELETE = handleOpenApiOperation;
