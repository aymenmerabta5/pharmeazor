/**
 * Admission control for storage uploads over the oRPC transports.
 *
 * Both `/api/rpc` and the OpenAPI `/api/*` route serve the same storage
 * procedures, so the semaphore and the actor set live here: two uploads per
 * process in total, one per actor, instead of two per route file.
 */

export const MAX_CONCURRENT_STORAGE_UPLOADS = 2;
// 15 MiB admits the 14 MiB base64 storage contract plus its JSON/oRPC envelope.
export const MAX_STORAGE_UPLOAD_BODY_BYTES = 15_728_640;
// Every other call is bounded well below that: the largest non-storage body is
// the 5 MiB manual-payment receipt, whose base64 plus envelope fits in 8 MiB.
export const MAX_STANDARD_BODY_BYTES = 8 * 1024 * 1024;

const STORAGE_UPLOAD_PATHS = new Set([
  "/api/storage/upload",
  "/api/rpc/storage/upload",
  "/api/storage/objects",
  "/api/storage/objects/base64",
  "/api/rpc/storage/uploadBase64",
]);
const activeStorageUploadActors = new Set<string>();
let activeStorageUploadCount = 0;

function normalizedStorageUploadPath(request: Request): string | null {
  try {
    const pathname = decodeURIComponent(new URL(request.url).pathname);
    return pathname.replace(/[/]+$/, "") || "/";
  } catch {
    return null;
  }
}

export function isStorageUploadRequest(request: Request): boolean {
  if (request.method !== "POST") return false;
  const pathname = normalizedStorageUploadPath(request);
  return pathname !== null && STORAGE_UPLOAD_PATHS.has(pathname);
}

export function storageUploadActorId(context: object): string | null {
  if (
    !("storageActor" in context) ||
    typeof context.storageActor !== "object" ||
    context.storageActor === null ||
    !("id" in context.storageActor) ||
    typeof context.storageActor.id !== "string" ||
    context.storageActor.id.length === 0
  ) {
    return null;
  }
  return context.storageActor.id;
}

export function isUnauthenticatedStorageUpload(request: Request, context: object): boolean {
  return isStorageUploadRequest(request) && storageUploadActorId(context) === null;
}

export function acquireStorageUploadAdmission(actorId: string): (() => void) | null {
  if (
    activeStorageUploadCount >= MAX_CONCURRENT_STORAGE_UPLOADS ||
    activeStorageUploadActors.has(actorId)
  ) {
    return null;
  }
  activeStorageUploadCount += 1;
  activeStorageUploadActors.add(actorId);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeStorageUploadCount -= 1;
    activeStorageUploadActors.delete(actorId);
  };
}
