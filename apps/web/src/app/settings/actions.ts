"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { logger } from "@repo/observability";
import { createRequestApplicationForRequest } from "@repo/services/application";

type ActionResult = { ok: true } | { ok: false; error: string };

async function requestApplication() {
  return createRequestApplicationForRequest(new Headers(await headers()));
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function revokeIdentitySessionAction(input: unknown): Promise<ActionResult> {
  const parsed = z.object({ sessionId: z.string().min(1) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid session" };
  try {
    await (await requestApplication()).identity.sessions.revoke(parsed.data);
    revalidatePath("/settings");
    return { ok: true };
  } catch (error) {
    // The customer only sees a generic failure; the cause must still be visible
    // to an operator instead of dying with the request.
    logger.error(`[settings] session revoke failed: ${describeError(error)}`);
    return { ok: false, error: "Session could not be revoked" };
  }
}

export async function revokeOtherIdentitySessionsAction(): Promise<ActionResult> {
  try {
    await (await requestApplication()).identity.sessions.revokeOthers();
    revalidatePath("/settings");
    return { ok: true };
  } catch (error) {
    logger.error(`[settings] revoke other sessions failed: ${describeError(error)}`);
    return { ok: false, error: "Sessions could not be revoked" };
  }
}
