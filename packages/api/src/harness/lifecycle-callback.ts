import "server-only";
import { agentAdmissionPort } from "./admission-adapter";
import {
  authenticatedEnvelope,
  asJsonObject,
  configuredInternalSecret,
  hasJsonContentType,
  privateNoContent,
  privateResponse,
  readBoundedBody,
} from "./internal-envelope";
import {
  isValidEveAdmissionLeaseId,
  isValidEveRuntimeEventId,
  isValidEveRuntimeEventType,
  isValidEveSessionId,
} from "@repo/services/harness";

const MAX_CALLBACK_BYTES = 4 * 1024;

export async function handleEveLifecycleCallback(request: Request): Promise<Response> {
  if (request.method !== "POST")
    return privateResponse(405, "method_not_allowed", "Method not allowed.");
  if (!hasJsonContentType(request)) {
    return privateResponse(415, "unsupported_media_type", "Expected application/json.");
  }
  const secret = configuredInternalSecret();
  if (!secret)
    return privateResponse(
      503,
      "eve_not_configured",
      "Eve lifecycle authentication is not configured.",
    );
  const bytes = await readBoundedBody(request, MAX_CALLBACK_BYTES);
  if (!bytes) return privateResponse(413, "payload_too_large", "Request body is too large.");
  if (!authenticatedEnvelope(request, bytes, secret)) {
    return privateResponse(401, "invalid_lifecycle_signature", "Invalid Eve lifecycle signature.");
  }
  const value = asJsonObject(bytes);
  if (!value)
    return privateResponse(400, "invalid_lifecycle_event", "Invalid Eve lifecycle event.");
  const eventAtValue = value.eventAt;
  const eventId = value.eventId;
  const eventType = value.eventType;
  const eveSessionId = value.eveSessionId;
  const leaseId = value.leaseId;
  if (
    typeof eventAtValue !== "string" ||
    typeof eventId !== "string" ||
    typeof eventType !== "string" ||
    typeof eveSessionId !== "string" ||
    (leaseId !== undefined && typeof leaseId !== "string") ||
    !isValidEveRuntimeEventId(eventId) ||
    !isValidEveRuntimeEventType(eventType) ||
    !isValidEveSessionId(eveSessionId) ||
    (typeof leaseId === "string" && !isValidEveAdmissionLeaseId(leaseId))
  ) {
    return privateResponse(400, "invalid_lifecycle_event", "Invalid Eve lifecycle event.");
  }
  const eventAt = new Date(eventAtValue);
  const now = new Date();
  // eventAt is Eve-owned metadata. Do not compare it with the application
  // clock: durable steps may run on a host whose wall clock is skewed. Replay
  // protection is the signed request timestamp plus the durable event-id fence.
  if (!Number.isFinite(eventAt.getTime())) {
    return privateResponse(
      400,
      "invalid_lifecycle_event",
      "Invalid Eve lifecycle event timestamp.",
    );
  }
  try {
    await agentAdmissionPort.recordRuntimeEvent({
      eventAt,
      eventId,
      eventType,
      eveSessionId,
      ...(typeof leaseId === "string" ? { leaseId } : {}),
      receivedAt: now,
    });
  } catch {
    return privateResponse(
      503,
      "eve_lifecycle_unavailable",
      "Eve lifecycle storage is unavailable.",
    );
  }
  return privateNoContent();
}
