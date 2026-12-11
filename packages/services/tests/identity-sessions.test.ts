import { describe, expect, it } from "bun:test";
import { identity } from "@repo/services";

const { createSessionUseCases } = identity;

type IdentityActor = identity.IdentityActor;
type IdentityAuditEvent = identity.IdentityAuditEvent;
type IdentitySession = identity.IdentitySession;
type IdentityAdapterPort = identity.IdentityAdapterPort;
type IdentityPersistencePort = identity.IdentityPersistencePort;
type IdentityUnitOfWorkContext = identity.IdentityUnitOfWorkContext;

const NOW = new Date("2026-01-01T06:00:00Z");

function session(id: string, overrides: Partial<IdentitySession> = {}): IdentitySession {
  return {
    id,
    userId: "user-1",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    authenticatedAt: new Date("2026-01-01T00:00:00Z"),
    expiresAt: new Date("2026-01-08T00:00:00Z"),
    revokedAt: null,
    activeOrganizationId: null,
    activeTeamId: null,
    ipAddress: null,
    userAgent: null,
    ...overrides,
  };
}

function actor(overrides: Partial<IdentityActor> = {}): IdentityActor {
  return {
    userId: "user-1",
    sessionId: "session-current",
    email: "user@example.test",
    emailVerified: true,
    // Authenticated six hours before NOW: far outside any five-minute window.
    authenticatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function createAdapter(rows: IdentitySession[]) {
  const audits: IdentityAuditEvent[] = [];
  const persistence = {
    async listSessions(userId: string) {
      return rows.filter((row) => row.userId === userId && !row.revokedAt);
    },
    async getSession(sessionId: string) {
      return rows.find((row) => row.id === sessionId) ?? null;
    },
    async revokeSession(input: { sessionId: string; userId: string; revokedAt: Date }) {
      const row = rows.find(
        (entry) => entry.id === input.sessionId && entry.userId === input.userId,
      );
      if (!row) throw new Error("Session revoke precondition failed");
      row.revokedAt = input.revokedAt;
      return row;
    },
    async revokeOtherSessions(input: { userId: string; exceptSessionId: string; revokedAt: Date }) {
      let revokedCount = 0;
      for (const row of rows) {
        if (
          row.userId === input.userId &&
          row.id !== input.exceptSessionId &&
          !row.revokedAt &&
          row.expiresAt > input.revokedAt
        ) {
          row.revokedAt = input.revokedAt;
          revokedCount += 1;
        }
      }
      return revokedCount;
    },
  } as unknown as IdentityPersistencePort;
  const adapter: IdentityAdapterPort = {
    query: persistence,
    unitOfWork: {
      async run<T>(work: (context: IdentityUnitOfWorkContext) => Promise<T>): Promise<T> {
        return await work({
          identity: persistence,
          audit: {
            async record(event) {
              audits.push(event);
            },
          },
        });
      },
    },
  };
  return { adapter, rows, audits };
}

function createUseCases(rows: IdentitySession[]) {
  const store = createAdapter(rows);
  const useCases = createSessionUseCases({ adapter: store.adapter, now: () => NOW });
  return { ...store, useCases };
}

describe("identity session revocation", () => {
  it("refuses to revoke another session long after the actor authenticated", async () => {
    const { useCases, rows, audits } = createUseCases([
      session("session-current"),
      session("session-other"),
    ]);

    await expect(useCases.revoke(actor(), "session-other")).rejects.toMatchObject({
      code: "IDENTITY_SESSION_NOT_FRESH",
    });

    expect(rows.find((row) => row.id === "session-other")?.revokedAt).toBeNull();
    expect(rows.find((row) => row.id === "session-current")?.revokedAt).toBeNull();
    expect(audits).toEqual([]);
  });

  it("refuses to revoke every other session long after the actor authenticated", async () => {
    const { useCases, rows } = createUseCases([
      session("session-current"),
      session("session-other-1"),
      session("session-other-2"),
    ]);

    await expect(useCases.revokeOthers(actor())).rejects.toMatchObject({
      code: "IDENTITY_SESSION_NOT_FRESH",
    });

    expect(rows.find((row) => row.id === "session-other-1")?.revokedAt).toBeNull();
    expect(rows.find((row) => row.id === "session-other-2")?.revokedAt).toBeNull();
    expect(rows.find((row) => row.id === "session-current")?.revokedAt).toBeNull();
  });

  it("revokes another session right after a fresh authentication", async () => {
    const { useCases, rows, audits } = createUseCases([
      session("session-current"),
      session("session-other"),
    ]);

    const result = await useCases.revoke(
      actor({ authenticatedAt: new Date(NOW.getTime() - 60_000) }),
      "session-other",
    );

    expect(result.changed).toBe(true);
    expect(rows.find((row) => row.id === "session-other")?.revokedAt).toEqual(NOW);
    expect(rows.find((row) => row.id === "session-current")?.revokedAt).toBeNull();
    expect(audits.map((event) => event.action)).toEqual(["identity.session.revoked"]);
  });

  it("still lets the owner sign out the current session when it is not fresh", async () => {
    const { useCases, rows } = createUseCases([session("session-current")]);

    const result = await useCases.revoke(actor(), "session-current");

    expect(result.changed).toBe(true);
    expect(rows.find((row) => row.id === "session-current")?.revokedAt).toEqual(NOW);
  });

  it("revokes every other session right after a fresh authentication", async () => {
    const { useCases, rows } = createUseCases([
      session("session-current"),
      session("session-other-1"),
      session("session-other-2"),
    ]);

    const result = await useCases.revokeOthers(
      actor({ authenticatedAt: new Date(NOW.getTime() - 60_000) }),
    );

    expect(result).toEqual({ revokedCount: 2, changed: true });
    expect(rows.find((row) => row.id === "session-current")?.revokedAt).toBeNull();
  });

  it("refuses a session owned by another user", async () => {
    const { useCases } = createUseCases([
      session("session-current"),
      session("session-foreign", { userId: "user-2" }),
    ]);

    await expect(useCases.revoke(actor(), "session-foreign")).rejects.toMatchObject({
      code: "IDENTITY_SESSION_FORBIDDEN",
    });
  });

  it("reports a session that no longer exists", async () => {
    const { useCases } = createUseCases([session("session-current")]);

    await expect(useCases.revoke(actor(), "session-missing")).rejects.toMatchObject({
      code: "IDENTITY_SESSION_NOT_FOUND",
    });
  });
});
