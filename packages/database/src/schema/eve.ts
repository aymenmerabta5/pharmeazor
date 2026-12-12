import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organizations, teams, users } from "./auth";

export const eveAgentSessions = pgTable(
  "eve_agent_sessions",
  {
    eveSessionId: text("eve_session_id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    organizationId: text("organization_id").references(() => organizations.id, {
      onDelete: "cascade",
    }),
    teamId: text("team_id").references(() => teams.id, { onDelete: "cascade" }),
    // Retain the non-secret Better Auth session id for audit even after that
    // login session is revoked or deleted. It is deliberately not a foreign
    // key: logout must never be blocked by durable agent history.
    createdByAuthSessionId: text("created_by_auth_session_id").notNull(),
    // Generated from the first prompt. Null until the title workflow runs.
    title: text("title"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    retiredAt: timestamp("retired_at", { withTimezone: true }),
  },
  (table) => [
    index("eve_agent_sessions_owner_idx").on(table.userId, table.organizationId, table.teamId),
    index("eve_agent_sessions_auth_session_idx").on(table.createdByAuthSessionId),
    index("eve_agent_sessions_retired_idx").on(table.retiredAt),
    index("eve_agent_sessions_user_updated_idx").on(table.userId, table.updatedAt),
  ],
);

/**
 * One entry of a public conversation snapshot.
 *
 * Shares store plain text only: Eve history seeding accepts user and assistant
 * turns with text, and a shared page must never render files, reasoning, or
 * tool payloads that belong to the owner's private transcript.
 */
export interface ConversationShareEntry {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  /**
   * Server-derived evidence verdict for assistant entries, stamped at share
   * creation. `true` means the stored text is the withheld placeholder, never
   * the answer body. Absent on user entries and on legacy snapshots written
   * before server-side sanitization existed; viewers treat an absent flag on
   * an assistant entry as "not yet verified" and re-derive at read time.
   */
  readonly blocked?: boolean;
}

/**
 * A public, read-only snapshot of one owned conversation.
 *
 * The snapshot is written when the owner shares and never changes afterwards,
 * so editing the conversation cannot silently change a link someone else
 * already holds. Revoking a link stamps `revokedAt`; the row stays for audit.
 */
export const agentConversationShares = pgTable(
  "agent_conversation_shares",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The unguessable path segment in `/share/<token>`. */
    token: text("token").notNull(),
    eveSessionId: text("eve_session_id")
      .notNull()
      .references(() => eveAgentSessions.eveSessionId, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    organizationId: text("organization_id").references(() => organizations.id, {
      onDelete: "cascade",
    }),
    teamId: text("team_id").references(() => teams.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    transcript: jsonb("transcript").$type<readonly ConversationShareEntry[]>().notNull(),
    /** Hash of the transcript, so an unchanged re-share reuses its link. */
    contentHash: text("content_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("agent_conversation_shares_token_unique").on(table.token),
    index("agent_conversation_shares_owner_idx").on(
      table.userId,
      table.organizationId,
      table.teamId,
    ),
    index("agent_conversation_shares_session_idx").on(table.eveSessionId, table.createdAt),
  ],
);

/**
 * Latest Eve-authored event per durable session. Its clock is exclusively
 * Eve's event clock, so callback replay ordering never compares app and Eve
 * wall clocks. It may precede the application ownership claim.
 */
export const eveAgentRuntimeSessions = pgTable("eve_agent_runtime_sessions", {
  eveSessionId: text("eve_session_id").primaryKey(),
  lastEventId: text("last_event_id").notNull(),
  lastEventAt: timestamp("last_event_at", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
});

/**
 * Append-only replay fence for lifecycle callbacks and authenticated tail
 * reconciliation. Event ids, rather than cross-process wall clocks, decide
 * whether one durable Eve event has already been applied.
 */
export const eveAgentRuntimeEvents = pgTable(
  "eve_agent_runtime_events",
  {
    eventId: text("event_id").primaryKey(),
    eveSessionId: text("eve_session_id").notNull(),
    eventType: text("event_type").notNull(),
    eventAt: timestamp("event_at", { withTimezone: true }).notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("eve_agent_runtime_events_session_idx").on(table.eveSessionId, table.receivedAt),
  ],
);

/**
 * One provider model call, as eve reports it on `model.call.settled`.
 *
 * The idempotency key is the provider-call identity, so a replay or a retried
 * callback cannot count the same tokens twice. The user is resolved from the
 * durable session by the trusted ingestion route, never supplied by a browser.
 */
export const agentAiUsage = pgTable(
  "agent_ai_usage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    idempotencyKey: text("idempotency_key").notNull(),
    eveSessionId: text("eve_session_id").notNull(),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    turnId: text("turn_id"),
    runId: text("run_id").notNull(),
    attempt: integer("attempt").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    /** Provider-reported cost in micro-dollars, when the provider reports one. */
    providerCostUsdMicros: integer("provider_cost_usd_micros"),
    finishReason: text("finish_reason"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("agent_ai_usage_idempotency_unique").on(table.idempotencyKey),
    index("agent_ai_usage_occurred_idx").on(table.occurredAt),
    index("agent_ai_usage_user_occurred_idx").on(table.userId, table.occurredAt),
    index("agent_ai_usage_session_idx").on(table.eveSessionId),
    index("agent_ai_usage_model_idx").on(table.provider, table.model),
  ],
);

/**
 * Durable admission leases bound successful paid operations per actor across
 * processes. Expired rows are pruned opportunistically by the adapter.
 */
export const eveAgentAdmissions = pgTable(
  "eve_agent_admissions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    organizationId: text("organization_id").references(() => organizations.id, {
      onDelete: "cascade",
    }),
    teamId: text("team_id").references(() => teams.id, { onDelete: "cascade" }),
    eveSessionId: text("eve_session_id"),
    operation: text("operation").$type<"create" | "follow" | "compact">().notNull(),
    plan: text("plan")
      .$type<
        | "basic"
        | "basic-yearly"
        | "standard"
        | "standard-yearly"
        | "pro"
        | "pro-yearly"
        | "sponsored"
      >()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    releasedAt: timestamp("released_at", { withTimezone: true }),
    lastRuntimeEventId: text("last_runtime_event_id"),
    lastRuntimeEventAt: timestamp("last_runtime_event_at", { withTimezone: true }),
  },
  (table) => [
    index("eve_agent_admissions_user_created_idx").on(table.userId, table.createdAt),
    index("eve_agent_admissions_user_expiry_idx").on(table.userId, table.expiresAt),
    index("eve_agent_admissions_user_session_idx").on(table.userId, table.eveSessionId),
    index("eve_agent_admissions_session_created_idx").on(table.eveSessionId, table.createdAt),
  ],
);
