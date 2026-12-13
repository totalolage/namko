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
