import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

// Installation bootstrap only. A matching verified sign-in must still activate membership.
export const householdSeed = pgTable(
  "household_seed",
  {
    singleton: boolean().primaryKey().default(true),
    email: text().notNull(),
  },
  (table) => [
    check("one_seed", sql`${table.singleton}`),
    check("nonempty_email", sql`length(trim(${table.email})) > 0`),
  ],
);

// Better Auth core tables. Field names follow Better Auth's model names.
export const user = pgTable("user", {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const session = pgTable("session", {
  id: text().primaryKey(),
  expiresAt: timestamp("expires_at").notNull(),
  token: text().notNull().unique(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

export const account = pgTable("account", {
  id: text().primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
  scope: text(),
  password: text(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const verification = pgTable("verification", {
  id: text().primaryKey(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// One row per admission. Readmission creates a new row, so a membership id is a generation.
export const membership = pgTable(
  "membership",
  {
    id: text().primaryKey(),
    email: text().notNull(),
    userId: text("user_id").references(() => user.id),
    parentId: text("parent_id").references((): AnyPgColumn => membership.id),
    root: boolean().notNull().default(false),
    status: text().notNull().default("active"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    removedAt: timestamp("removed_at"),
  },
  (table) => [
    check("membership_status", sql`${table.status} in ('active', 'removed')`),
    check("root_has_no_parent", sql`(${table.root}) = (${table.parentId} is null)`),
    uniqueIndex("one_active_membership").on(table.email).where(sql`${table.status} = 'active'`),
    uniqueIndex("one_root").on(table.root).where(sql`${table.root}`),
  ],
);

export const invitation = pgTable(
  "invitation",
  {
    id: text().primaryKey(),
    email: text().notNull(),
    inviterId: text("inviter_id")
      .notNull()
      .references(() => membership.id),
    status: text().notNull().default("open"),
    usedBy: text("used_by").references(() => membership.id),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    check("invitation_status", sql`${table.status} in ('open', 'used', 'cancelled')`),
    uniqueIndex("one_open_invitation").on(table.email).where(sql`${table.status} = 'open'`),
  ],
);

// One request per address ever. A decline closes the request path for that address.
export const accessRequest = pgTable(
  "access_request",
  {
    id: text().primaryKey(),
    email: text().notNull().unique(),
    userId: text("user_id").references(() => user.id),
    status: text().notNull().default("pending"),
    decidedBy: text("decided_by").references(() => membership.id),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    decidedAt: timestamp("decided_at"),
  },
  (table) => [
    check(
      "request_status",
      sql`${table.status} in ('pending', 'approved', 'declined', 'superseded')`,
    ),
  ],
);

// The cursor is the sequence number. Operation ids deduplicate retries.
export const syncOperation = pgTable(
  "sync_operation",
  {
    seq: bigserial({ mode: "number" }).primaryKey(),
    id: text().notNull().unique(),
    membershipId: text("membership_id")
      .notNull()
      .references(() => membership.id),
    trip: integer().notNull(),
    at: bigint({ mode: "number" }).notNull(),
    kind: text().notNull(),
    body: jsonb().notNull(),
    receivedAt: timestamp("received_at").notNull().defaultNow(),
  },
  (table) => [index("sync_operation_membership").on(table.membershipId)],
);

// The first accepted resolution of a shared conflict wins.
export const resolution = pgTable("resolution", {
  conflict: text().primaryKey(),
  operationId: text("operation_id")
    .notNull()
    .references(() => syncOperation.id),
});

// Photo bytes live on disk outside the database, addressed by SHA-256.
export const photo = pgTable(
  "photo",
  {
    id: text().primaryKey(),
    membershipId: text("membership_id")
      .notNull()
      .references(() => membership.id),
    sha256: text().notNull(),
    contentType: text("content_type").notNull(),
    size: integer().notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [check("photo_sha256", sql`${table.sha256} ~ '^[0-9a-f]{64}$'`)],
);

// Singleton AI enrichment configuration and monotonically increasing manifest revision.
export const householdAiSettings = pgTable(
  "household_ai_settings",
  {
    singleton: boolean().primaryKey().default(true),
    enabled: boolean().notNull().default(true),
    geminiFallback: boolean("gemini_fallback").notNull().default(true),
    monthlyCapMicrousd: bigint("monthly_cap_microusd", { mode: "number" })
      .notNull()
      .default(10_000_000),
    locales: jsonb().$type<readonly string[]>().notNull().default(["cs", "uk"]),
    revision: bigint({ mode: "number" }).notNull().default(0),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    check("one_ai_settings", sql`${table.singleton}`),
    check("nonnegative_cap", sql`${table.monthlyCapMicrousd} >= 0`),
    check(
      "nonempty_locales",
      sql`jsonb_typeof(${table.locales}) = 'array' AND jsonb_array_length(${table.locales}) > 0`,
    ),
  ],
);

// Deduplicated visual concepts shared by similar household items or owned by a recipe.
export const visualConcept = pgTable(
  "visual_concept",
  {
    id: text().primaryKey(),
    kind: text().notNull(),
    slug: text().notNull(),
    canonicalSubject: text("canonical_subject").notNull(),
    visualBrief: text("visual_brief").notNull(),
    styleVersion: integer("style_version").notNull().default(1),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    check("concept_kind", sql`${table.kind} in ('ingredient', 'recipe')`),
    check("concept_slug_nonempty", sql`length(trim(${table.slug})) > 0`),
    uniqueIndex("visual_concept_kind_slug").on(table.kind, table.slug),
  ],
);

// Fast deterministic Layer 1 lookup from normalized ingredient name to visual concept.
export const conceptAlias = pgTable(
  "concept_alias",
  {
    normalizedKey: text("normalized_key").primaryKey(),
    conceptId: text("concept_id")
      .notNull()
      .references(() => visualConcept.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [index("concept_alias_concept").on(table.conceptId)],
);

// Many-to-one mapping from household item or recipe ID to a visual concept.
export const entityVisual = pgTable(
  "entity_visual",
  {
    entityKind: text("entity_kind").notNull(),
    entityId: text("entity_id").notNull(),
    conceptId: text("concept_id")
      .notNull()
      .references(() => visualConcept.id, { onDelete: "cascade" }),
    source: text().notNull().default("auto"),
    inputFingerprint: text("input_fingerprint").notNull(),
    instructions: text(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.entityKind, table.entityId] }),
    check("entity_visual_kind", sql`${table.entityKind} in ('ingredient', 'recipe')`),
    check("entity_visual_source", sql`${table.source} in ('auto', 'manual')`),
    index("entity_visual_concept").on(table.conceptId),
  ],
);

// Generated variants for a visual concept, backed by content-addressed files on disk.
export const assetVariant = pgTable(
  "asset_variant",
  {
    conceptId: text("concept_id")
      .notNull()
      .references(() => visualConcept.id, { onDelete: "cascade" }),
    variant: text().notNull(),
    sha256: text(),
    contentType: text("content_type"),
    width: integer(),
    height: integer(),
    size: integer(),
    status: text().notNull().default("pending"),
    provider: text(),
    promptVersion: integer("prompt_version").notNull().default(1),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.conceptId, table.variant] }),
    check("asset_variant_name", sql`${table.variant} in ('profile', 'hero', 'icon', 'texture')`),
    check("asset_variant_status", sql`${table.status} in ('pending', 'ready', 'failed')`),
    check(
      "asset_variant_sha256",
      sql`${table.sha256} is null OR ${table.sha256} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "asset_variant_ready_fields",
      sql`${table.status} <> 'ready' OR (${table.sha256} is not null AND ${table.contentType} is not null AND ${table.width} > 0 AND ${table.height} > 0 AND ${table.size} > 0)`,
    ),
  ],
);

// Row-per-locale translations expandable to any future BCP-47 locale without migrations.
export const entityTranslation = pgTable(
  "entity_translation",
  {
    entityKind: text("entity_kind").notNull(),
    entityId: text("entity_id").notNull(),
    locale: text().notNull(),
    sourceHash: text("source_hash").notNull(),
    sourceText: text("source_text").notNull().default(""),
    text: text().notNull(),
    source: text().notNull().default("auto"),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.entityKind, table.entityId, table.locale] }),
    check("translation_kind", sql`${table.entityKind} in ('ingredient', 'recipe')`),
    check("translation_source", sql`${table.source} in ('input', 'auto')`),
    check(
      "translation_nonempty",
      sql`length(trim(${table.locale})) > 0 AND length(trim(${table.text})) > 0`,
    ),
  ],
);

// Durable background queue for LLM analysis, asset generation and locale backfill.
export const enrichmentJob = pgTable(
  "enrichment_job",
  {
    id: text().primaryKey(),
    kind: text().notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    entityKind: text("entity_kind"),
    entityId: text("entity_id"),
    conceptId: text("concept_id").references(() => visualConcept.id, { onDelete: "cascade" }),
    payload: jsonb().notNull().default({}),
    priority: integer().notNull().default(50),
    status: text().notNull().default("pending"),
    attempts: integer().notNull().default(0),
    notBefore: timestamp("not_before").notNull().defaultNow(),
    lastError: text("last_error"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    check("job_kind", sql`${table.kind} in ('analyze', 'concept_assets', 'backfill_locale')`),
    check(
      "job_status",
      sql`${table.status} in ('pending', 'running', 'done', 'failed', 'paused_budget')`,
    ),
    check(
      "job_entity_kind",
      sql`${table.entityKind} is null OR ${table.entityKind} in ('ingredient', 'recipe')`,
    ),
    uniqueIndex("enrichment_job_active_dedupe")
      .on(table.dedupeKey)
      .where(sql`${table.status} in ('pending', 'running', 'paused_budget')`),
    index("enrichment_job_claim").on(table.status, table.priority, table.notBefore),
  ],
);

// Per-call spend ledger enforcing the household-wide monthly spending cap.
export const aiUsageLedger = pgTable(
  "ai_usage_ledger",
  {
    id: text().primaryKey(),
    month: text().notNull(),
    jobId: text("job_id"),
    provider: text().notNull(),
    model: text().notNull(),
    operation: text().notNull(),
    costMicrousd: bigint("cost_microusd", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    check("usage_month", sql`${table.month} ~ '^[0-9]{4}-[0-9]{2}$'`),
    check("usage_provider", sql`${table.provider} in ('openai', 'gemini')`),
    check("usage_nonnegative", sql`${table.costMicrousd} >= 0`),
    index("ai_usage_ledger_month").on(table.month),
  ],
);

// Last sync_operation sequence number processed by the server enrichment watcher.
export const enrichmentCursor = pgTable(
  "enrichment_cursor",
  {
    singleton: boolean().primaryKey().default(true),
    lastSeq: bigint("last_seq", { mode: "number" }).notNull().default(0),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    check("one_enrichment_cursor", sql`${table.singleton}`),
    check("nonnegative_cursor", sql`${table.lastSeq} >= 0`),
  ],
);
