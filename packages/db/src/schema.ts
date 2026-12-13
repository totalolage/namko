import { sql } from "drizzle-orm";
import { boolean, check, pgTable, text } from "drizzle-orm/pg-core";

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
