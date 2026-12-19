import { expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as Str from "effect/String";
import {
  aiUsageLedger,
  assetVariant,
  conceptAlias,
  enrichmentCursor,
  enrichmentJob,
  entityTranslation,
  entityVisual,
  householdAiSettings,
  householdSeed,
  visualConcept,
} from "../src/schema";

test("migrations can run twice and allow one manually seeded address", async () => {
  const client = new PGlite();
  try {
    const db = drizzle({ client });
    const options = { migrationsFolder: `${import.meta.dir}/../drizzle` };
    await migrate(db, options);
    const seed = (email: string, singleton = true) =>
      db.insert(householdSeed).values({ email, singleton }).execute();
    await expect(seed(" ")).rejects.toThrow();
    await seed("root@example.test");
    await migrate(db, options);
    await expect(seed("other@example.test")).rejects.toThrow();
    await expect(seed("other@example.test", false)).rejects.toThrow();
    expect(await db.select().from(householdSeed)).toEqual([
      { singleton: true, email: "root@example.test" },
    ]);
  } finally {
    await client.close();
  }
}, 30000);

test("enrichment tables enforce singleton, variant, translation, job dedupe and ledger invariants", async () => {
  const client = new PGlite();
  try {
    const db = drizzle({ client });
    await migrate(db, { migrationsFolder: `${import.meta.dir}/../drizzle` });

    // Singleton settings & cursor
    await db.insert(householdAiSettings).values({ singleton: true }).execute();
    await expect(
      db.insert(householdAiSettings).values({ singleton: false }).execute(),
    ).rejects.toThrow();
    await expect(
      db.insert(householdAiSettings).values({ singleton: true, locales: [] }).execute(),
    ).rejects.toThrow();
    await db.insert(enrichmentCursor).values({ singleton: true, lastSeq: 0 }).execute();

    // Concepts, aliases, entity bindings and asset variants
    await db
      .insert(visualConcept)
      .values({
        id: "c-cream",
        kind: "ingredient",
        slug: "cream",
        canonicalSubject: "cream",
        visualBrief: "A small ceramic pitcher of fresh white cream",
      })
      .execute();
    await db
      .insert(conceptAlias)
      .values({ normalizedKey: "smetana na vareni", conceptId: "c-cream" })
      .execute();
    await db
      .insert(entityVisual)
      .values({
        entityKind: "ingredient",
        entityId: "item-1",
        conceptId: "c-cream",
        inputFingerprint: "fp-1",
      })
      .execute();

    // Ready variant requires sha256 + metadata
    await expect(
      db
        .insert(assetVariant)
        .values({ conceptId: "c-cream", variant: "profile", status: "ready" })
        .execute(),
    ).rejects.toThrow();
    await db
      .insert(assetVariant)
      .values({
        conceptId: "c-cream",
        variant: "profile",
        status: "ready",
        sha256: Str.repeat(64)("a"),
        contentType: "image/webp",
        width: 768,
        height: 768,
        size: 12345,
        provider: "openai",
      })
      .execute();

    // Row-per-locale translations reject empty text/locale
    await expect(
      db
        .insert(entityTranslation)
        .values({
          entityKind: "ingredient",
          entityId: "item-1",
          locale: "uk",
          sourceHash: "h1",
          text: "   ",
        })
        .execute(),
    ).rejects.toThrow();
    await db
      .insert(entityTranslation)
      .values([
        {
          entityKind: "ingredient",
          entityId: "item-1",
          locale: "cs",
          sourceHash: "h1",
          text: "Smetana na vaření",
          source: "input",
        },
        {
          entityKind: "ingredient",
          entityId: "item-1",
          locale: "uk",
          sourceHash: "h1",
          text: "Вершки для приготування",
          source: "auto",
        },
      ])
      .execute();

    // Active job dedupe index prevents duplicate active jobs, allows done history
    await db
      .insert(enrichmentJob)
      .values({ id: "j1", kind: "analyze", dedupeKey: "analyze:ingredient:item-1" })
      .execute();
    await expect(
      db
        .insert(enrichmentJob)
        .values({ id: "j2", kind: "analyze", dedupeKey: "analyze:ingredient:item-1" })
        .execute(),
    ).rejects.toThrow();

    // Usage ledger validates month format and provider
    await expect(
      db
        .insert(aiUsageLedger)
        .values({
          id: "u-bad",
          month: "2026-1",
          provider: "openai",
          model: "gpt-6-luna",
          operation: "analyze",
          costMicrousd: 100,
        })
        .execute(),
    ).rejects.toThrow();
    await db
      .insert(aiUsageLedger)
      .values({
        id: "u-1",
        month: "2026-12",
        jobId: "j1",
        provider: "openai",
        model: "gpt-6-luna",
        operation: "analyze",
        costMicrousd: 500,
      })
      .execute();
  } finally {
    await client.close();
  }
}, 30000);
