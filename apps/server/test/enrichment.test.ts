import { expect, test } from "bun:test";
import * as BunServices from "@effect/platform-bun/BunServices";
import { pgliteLayer } from "@namko/db/testing";
import * as Arr from "effect/Array";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import OpenAI from "openai";
import { allVariants, entityKey, localizedEntityName } from "../../../packages/core/src/enrichment";
import type { Viewer } from "../src/auth/identity";
import { conservativeCostMicrousd, estimatedConceptCostMicrousd } from "../src/enrichment/prompts";
import {
  EnrichmentProviders,
  makeEnrichmentProviders,
  type OpenAIEnrichmentClient,
} from "../src/enrichment/providers";
import { Enrichment } from "../src/enrichment/service";
import { saveReadyVariant } from "../src/enrichment/store";
import { encodePng } from "../src/enrichment/tiling";
import { Household } from "../src/household/service";
import { PhotoFiles } from "../src/photos/service";
import { Sync } from "../src/sync/service";
import { startHarness } from "./harness";

const rootEmail = "root@example.test";
const rootViewer: Viewer = { userId: "u-root", email: rootEmail, name: "Root" };

const tinyPng = (shade = 230) => {
  const pixels = new Uint8Array(16 * 16 * 4).fill(shade);
  return Effect.runPromise(encodePng({ width: 16, height: 16, pixels }));
};

const encodeJsonOpt = Schema.encodeOption(Schema.fromJsonString(Schema.Json));
const encodeJson = (value: Schema.Json) => Option.getOrElse(encodeJsonOpt(value), () => "{}");
const existingCreamPattern = /"id":"([^"]+)","slug":"cream"/u;
const entityNamePattern = /\nName: "([^"]+)"/u;

function makeFakeProviders() {
  const images: { prompt: string; edit: boolean }[] = [];
  let analyzeCalls = 0;
  const pngPromise = tinyPng();
  const heroPromise = tinyPng(150);
  const openai: OpenAIEnrichmentClient = {
    textModel: "gpt-6-luna",
    imageModel: "gpt-image-2",
    analyzeJson: (prompt) => {
      analyzeCalls += 1;
      const isRecipe = Str.includes("Entity kind: recipe")(prompt);
      const wantsEn = Str.includes('"en"')(prompt);
      if (isRecipe) {
        return Promise.resolve(
          encodeJson({
            detectedLocale: "cs",
            translations: wantsEn
              ? { cs: "Guláš", uk: "Гуляш", en: "Goulash" }
              : { cs: "Guláš", uk: "Гуляш" },
            concept: {
              action: "create",
              slug: "goulash",
              canonicalSubject: "beef goulash",
              visualBrief: "Warm ceramic bowl of rich Czech beef goulash",
            },
          }),
        );
      }
      if (Str.includes("Вершки для збивання")(prompt)) {
        return Promise.resolve(
          encodeJson({
            detectedLocale: "uk",
            translations: wantsEn
              ? { cs: "Smetana ke šlehání", uk: "Вершки для збивання", en: "Whipping cream" }
              : { cs: "Smetana ke šlehání", uk: "Вершки для збивання" },
            concept: {
              action: "create",
              slug: "whipping-cream",
              canonicalSubject: "cream",
              visualBrief: "Cream jug",
            },
          }),
        );
      }
      // Reuse existing cream concept if present in prompt.
      const existingMatch = existingCreamPattern.exec(prompt);
      const concept =
        existingMatch?.[1] !== undefined
          ? { action: "reuse", conceptId: existingMatch[1] }
          : {
              action: "create",
              slug: "cream",
              canonicalSubject: "fresh cream",
              visualBrief: "Small white ceramic pitcher of fresh cream",
            };
      const nameMatch = entityNamePattern.exec(prompt);
      const entityName = nameMatch?.[1] ?? "";
      const isSlehani = Str.includes("šlehání")(entityName);
      return Promise.resolve(
        encodeJson({
          detectedLocale: "cs",
          translations: wantsEn
            ? {
                cs: isSlehani ? "Smetana ke šlehání" : "Smetana na vaření",
                uk: isSlehani ? "Вершки для збивання" : "Вершки для приготування",
                en: isSlehani ? "Whipping cream" : "Cooking cream",
              }
            : {
                cs: isSlehani ? "Smetana ke šlehání" : "Smetana na vaření",
                uk: isSlehani ? "Вершки для збивання" : "Вершки для приготування",
              },
          concept,
        }),
      );
    },
    generateImage: ({ prompt }) => {
      images.push({ prompt, edit: false });
      return pngPromise;
    },
    editImage: ({ prompt, size }) => {
      images.push({ prompt, edit: true });
      return size === "1536x1024" ? heroPromise : pngPromise;
    },
  };
  return {
    layer: Layer.succeed(EnrichmentProviders, makeEnrichmentProviders({ openai })),
    images,
    counts: () => ({ analyzeCalls, imageCalls: images.length }),
  };
}

const drainWorker = Effect.gen(function* () {
  const enrichment = yield* Enrichment;
  for (let i = 0; i < 30; i++) {
    const ran = yield* enrichment.processNext();
    if (!ran) return i;
  }
  return 30;
});

test("dedupes cream items into one concept, generates recipe hero, retranslates on edit, detaches and backfills locales", async () => {
  const fake = makeFakeProviders();
  const checkRecipeEdits = Effect.fn("checkRecipeEdits")(function* (
    membership: string,
    referenceSha256: string,
    profileSha256: string,
  ) {
    expect(profileSha256).not.toBe(referenceSha256);
    const enrichment = yield* Enrichment;
    const recipe = { membership, entityKind: "recipe", entityId: "r-goulash" } as const;
    const stale = yield* enrichment
      .regenerate(rootViewer, {
        ...recipe,
        referenceSha256: profileSha256,
      })
      .pipe(Effect.result);
    expect(stale._tag).toBe("Failure");
    const before = yield* enrichment.getSettings(rootViewer, membership);
    // A normal pack fits, but supplying the extra image would exceed the cap.
    yield* enrichment.updateSettings(rootViewer, {
      membership,
      monthlyCapMicrousd:
        before.spentMicrousd +
        conservativeCostMicrousd("analyze") +
        estimatedConceptCostMicrousd("recipe"),
    });
    const start = fake.images.length;
    yield* enrichment.regenerate(rootViewer, {
      ...recipe,
      referenceSha256,
      instructions: "Keep the bowl but remove the garnish",
    });
    yield* enrichment.processNext();
    const pending = yield* enrichment.manifest(rootViewer, membership);
    if (pending === "unchanged") return yield* Effect.die("expected manifest");
    const binding = pending.entities[entityKey("recipe", recipe.entityId)];
    expect(binding?.status).toBe("pending");
    expect(pending.concepts[binding?.conceptId ?? ""]?.variants.hero?.sha256).toBe(referenceSha256);
    yield* enrichment.blob(rootViewer, referenceSha256);
    const paused = yield* enrichment.processNext();
    expect(paused).toBe(true);
    const idle = yield* enrichment.processNext();
    expect(idle).toBe(false);
    expect(fake.images.length).toBe(start);
    yield* enrichment.updateSettings(rootViewer, {
      membership,
      monthlyCapMicrousd: before.settings.monthlyCapMicrousd,
    });
    yield* drainWorker;
    expect(fake.images[start]?.edit).toBe(true);
    expect(fake.images[start]?.prompt).toContain("Keep the bowl but remove the garnish");
    expect(fake.images.length - start).toBe(3);

    yield* enrichment.regenerate(rootViewer, { ...recipe, instructions: "Use a blue plate" });
    yield* drainWorker;
    expect(fake.images[start + 3]?.edit).toBe(false);
    expect(fake.images[start + 3]?.prompt).toContain("Use a blue plate");
    expect(fake.images[start + 3]?.prompt).not.toContain("remove the garnish");
    expect(fake.images.length - start).toBe(6);
  });

  const program = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectory({ prefix: "namko-enrich-test-" });
    const baseLayer = Layer.mergeAll(
      pgliteLayer,
      PhotoFiles.directory(dir),
      fake.layer,
      SecureRandom.layerWebCrypto,
      Digest.layerWebCrypto,
    );
    const householdLayer = Household.layer.pipe(Layer.provideMerge(baseLayer));
    const runtimeLayer = Layer.mergeAll(Sync.layer, Enrichment.manualLayer).pipe(
      Layer.provideMerge(householdLayer),
    );

    return yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const household = yield* Household;
      const sync = yield* Sync;
      const enrichment = yield* Enrichment;

      yield* sql`INSERT INTO "user" (id, name, email, email_verified) VALUES ('u-root', 'Root', ${rootEmail}, true)`;
      yield* sql`INSERT INTO household_seed (email) VALUES (${rootEmail})`;
      const status = yield* household.status(rootViewer);
      if (status.status !== "active") return yield* Effect.die("expected active root");
      const membership = status.membership;

      // Push two cream items and one recipe.
      yield* sync.push(rootViewer, {
        membership,
        operations: [
          {
            v: 1,
            id: "op-1",
            membership,
            trip: 0,
            at: 1000,
            kind: "add",
            item: "i-cook",
            name: "Smetana na vaření 12%",
            unit: "ml",
            amount: 250,
          },
          {
            v: 1,
            id: "op-2",
            membership,
            trip: 0,
            at: 1001,
            kind: "add",
            item: "i-whip",
            name: "Smetana ke šlehání 33%",
            unit: "ml",
            amount: 250,
          },
          {
            v: 1,
            id: "op-3",
            membership,
            trip: 0,
            at: 1002,
            kind: "recipe",
            recipe: "r-goulash",
            base: "",
            name: "Guláš",
            ingredients: [
              { item: "i-cook", name: "Smetana na vaření 12%", amount: 100, unit: "ml" },
            ],
          },
        ],
      });

      const queued = yield* enrichment.syncFromLog();
      expect(queued).toBe(3);
      yield* drainWorker;

      const manifest = yield* enrichment.manifest(rootViewer, membership);
      if (manifest === "unchanged") return yield* Effect.die("expected manifest");

      // Both cream items share ONE visual concept without a hero variant.
      const cookBinding = manifest.entities[entityKey("ingredient", "i-cook")];
      const whipBinding = manifest.entities[entityKey("ingredient", "i-whip")];
      expect(cookBinding?.conceptId).toBeDefined();
      expect(whipBinding?.conceptId).toBe(cookBinding?.conceptId);
      expect(cookBinding?.sharedCount).toBe(2);

      const creamConcept = manifest.concepts[cookBinding?.conceptId ?? ""];
      expect(
        Arr.sort(
          Arr.filter(allVariants, (variant) => creamConcept?.variants[variant] !== undefined),
          Order.String,
        ),
      ).toEqual(["icon", "profile"]);

      // Recipe gets hero too; texture is deferred for both kinds.
      const recipeBinding = manifest.entities[entityKey("recipe", "r-goulash")];
      const recipeConcept = manifest.concepts[recipeBinding?.conceptId ?? ""];
      expect(
        Arr.sort(
          Arr.filter(allVariants, (variant) => recipeConcept?.variants[variant] !== undefined),
          Order.String,
        ),
      ).toEqual(["hero", "icon", "profile"]);

      // Auto-translations populated for both cs and uk.
      expect(manifest.translations[entityKey("ingredient", "i-cook")]).toEqual({
        cs: "Smetana na vaření",
        uk: "Вершки для приготування",
      });

      // Blob download works for stored SHA-256.
      const profileSha = creamConcept?.variants.profile?.sha256 ?? "";
      const blob = yield* enrichment.blob(rootViewer, profileSha);
      expect(blob.contentType).toBe("image/webp");
      expect(blob.bytes.length).toBeGreaterThan(0);

      // Unchanged check returns "unchanged".
      const unchanged = yield* enrichment.manifest(rootViewer, membership, manifest.revision);
      expect(unchanged).toBe("unchanged");

      yield* checkRecipeEdits(
        membership,
        recipeConcept?.variants.hero?.sha256 ?? "",
        recipeConcept?.variants.profile?.sha256 ?? "",
      );

      // A texture generated before deferral survives a forced regenerate and is not redrawn.
      const creamId = cookBinding?.conceptId ?? "";
      yield* saveReadyVariant({
        conceptId: creamId,
        variant: "texture",
        sha256: profileSha,
        contentType: "image/webp",
        width: 512,
        height: 512,
        size: blob.bytes.length,
        provider: "openai",
        promptVersion: 1,
      });
      const imagesBeforeForce = fake.counts().imageCalls;
      yield* enrichment.regenerate(rootViewer, {
        membership,
        entityKind: "ingredient",
        entityId: "i-cook",
      });
      yield* drainWorker;
      expect(fake.counts().imageCalls - imagesBeforeForce).toBe(2);
      const afterForce = yield* enrichment.manifest(rootViewer, membership);
      if (afterForce === "unchanged") return yield* Effect.die("expected regenerated manifest");
      expect(afterForce.entities[entityKey("ingredient", "i-cook")]?.status).toBe("ready");
      expect(afterForce.concepts[creamId]?.variants.texture?.sha256).toBe(profileSha);

      // Detach ("Own picture") splits i-whip onto its own concept.
      yield* enrichment.regenerate(rootViewer, {
        membership,
        entityKind: "ingredient",
        entityId: "i-whip",
        instructions: "Tall blue carton",
        detach: true,
      });
      yield* drainWorker;
      const afterDetach = yield* enrichment.manifest(rootViewer, membership);
      if (afterDetach === "unchanged") return yield* Effect.die("expected updated manifest");
      expect(afterDetach.entities[entityKey("ingredient", "i-whip")]?.conceptId).not.toBe(
        afterDetach.entities[entityKey("ingredient", "i-cook")]?.conceptId,
      );
      expect(afterDetach.entities[entityKey("ingredient", "i-whip")]?.source).toBe("manual");

      // Renaming in Ukrainian re-translates Czech and keeps translations synced.
      yield* sync.push(rootViewer, {
        membership,
        operations: [
          {
            v: 1,
            id: "op-4",
            membership,
            trip: 0,
            at: 2000,
            kind: "set",
            item: "i-whip",
            name: "Вершки для збивання",
            unit: "",
            amount: null,
            photoOnly: true,
          },
        ],
      });
      yield* enrichment.syncFromLog();
      yield* drainWorker;
      const afterRename = yield* enrichment.manifest(rootViewer, membership);
      if (afterRename === "unchanged") return yield* Effect.die("expected renamed manifest");
      expect(afterRename.translations[entityKey("ingredient", "i-whip")]).toEqual({
        cs: "Smetana ke šlehání",
        uk: "Вершки для збивання",
      });

      // Adding a 3rd locale ("en") automatically backfills English translations without regenerating images.
      const imagesBeforeBackfill = fake.counts().imageCalls;
      yield* enrichment.updateSettings(rootViewer, {
        membership,
        locales: ["cs", "uk", "en"],
      });
      yield* drainWorker;
      expect(fake.counts().imageCalls).toBe(imagesBeforeBackfill);
      const afterBackfill = yield* enrichment.manifest(rootViewer, membership);
      if (afterBackfill === "unchanged") return yield* Effect.die("expected backfilled manifest");
      expect(afterBackfill.locales).toEqual(["cs", "uk", "en"]);
      expect(afterBackfill.translations[entityKey("recipe", "r-goulash")]?.["en"]).toBe("Goulash");

      // Monthly spending cap pauses new jobs and raising cap resumes them.
      const settingsBefore = yield* enrichment.getSettings(rootViewer, membership);
      expect(settingsBefore.spentMicrousd).toBeGreaterThan(0);
      yield* enrichment.updateSettings(rootViewer, {
        membership,
        monthlyCapMicrousd: settingsBefore.spentMicrousd,
      });
      yield* sync.push(rootViewer, {
        membership,
        operations: [
          {
            v: 1,
            id: "op-5",
            membership,
            trip: 0,
            at: 3000,
            kind: "add",
            item: "i-capped",
            name: "Jablka",
            unit: "kg",
            amount: 1,
          },
        ],
      });
      yield* enrichment.syncFromLog();
      yield* drainWorker;
      const paused = yield* sql<{ status: string }>`
        SELECT status FROM enrichment_job WHERE entity_id = 'i-capped'`;
      expect(paused[0]?.status).toBe("paused_budget");

      // Raising monthly cap resumes the paused job to completion.
      yield* enrichment.updateSettings(rootViewer, {
        membership,
        monthlyCapMicrousd: settingsBefore.spentMicrousd + 5_000_000,
      });
      yield* drainWorker;
      const resumed = yield* sql<{ status: string }>`
        SELECT status FROM enrichment_job WHERE entity_id = 'i-capped' AND kind = 'analyze'`;
      expect(resumed[0]?.status).toBe("done");
    }).pipe(
      Effect.provide(runtimeLayer),
      Effect.ensuring(fs.remove(dir, { recursive: true }).pipe(Effect.ignore)),
    );
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

  await Effect.runPromise(program);
}, 30000);

test("concept cost estimate covers only eager variants, excluding deferred texture", () => {
  // Conservative provider price: profile 55k + hero 60k + icon 70k; no texture base or seam pass.
  expect(estimatedConceptCostMicrousd("recipe")).toBe(185_000);
  expect(estimatedConceptCostMicrousd("ingredient")).toBe(125_000);
});

test("enrichment HTTP endpoints require membership and serve settings and manifest", async () => {
  const harness = await startHarness(rootEmail);
  try {
    const member = harness.as(rootEmail);
    const membership = await Effect.runPromise(member.membership);

    const anon = await Effect.runPromise(
      harness.anonymous.call("GET", "/api/enrichment?membership=x"),
    );
    expect(anon.status).toBe(401);

    const initial = await Effect.runPromise(
      member.call("GET", `/api/enrichment?membership=${encodeURIComponent(membership)}`),
    );
    expect(initial.status).toBe(200);
    expect(initial.body).toMatchObject({ revision: 0, locales: ["cs", "uk"] });

    const malformed = await Effect.runPromise(
      member.call("POST", "/api/enrichment/regenerate", {
        membership,
        entityKind: "recipe",
        entityId: "recipe",
        referenceSha256: "../file",
      }),
    );
    expect(malformed.status).toBe(400);

    const notModified = await Effect.runPromise(
      member.request("GET", `/api/enrichment?membership=${encodeURIComponent(membership)}&since=0`),
    );
    expect(notModified.status).toBe(304);

    const settings = await Effect.runPromise(
      member.call("GET", `/api/enrichment/settings?membership=${encodeURIComponent(membership)}`),
    );
    expect(settings.status).toBe(200);
    expect(settings.body).toMatchObject({
      spentMicrousd: 0,
      settings: { enabled: true, geminiFallback: true, locales: ["cs", "uk"] },
    });

    const updated = await Effect.runPromise(
      member.call("PUT", "/api/enrichment/settings", {
        membership,
        monthlyCapMicrousd: 5_000_000,
        locales: ["cs", "uk", "en"],
      }),
    );
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({
      settings: { monthlyCapMicrousd: 5_000_000, locales: ["cs", "uk", "en"] },
    });

    const missingBlob = await Effect.runPromise(
      member.call("GET", `/api/enrichment/blobs/${Str.repeat(64)("f")}`),
    );
    expect(missingBlob.status).toBe(404);
  } finally {
    await harness.close();
  }
}, 30000);

test("review regressions R1-R6 and R8: rename freshness, stale lease reclaim, month rollover, backfill stability, I/O faults, mid-run requeue and outage backoff", async () => {
  const png = await tinyPng();
  let analyzeCalls = 0;
  let imageCalls = 0;
  let failImages = 0;
  let failAnalyze = false;
  let failHero = false;
  let onRunningAnalyze: (() => Promise<void>) | undefined;

  const openai: OpenAIEnrichmentClient = {
    textModel: "gpt-6-luna",
    imageModel: "gpt-image-2",
    analyzeJson: async (prompt) => {
      analyzeCalls += 1;
      if (failAnalyze) throw new OpenAI.APIError(503, {}, "provider-down", new Headers());
      if (onRunningAnalyze !== undefined) {
        const hook = onRunningAnalyze;
        onRunningAnalyze = undefined;
        await hook();
      }
      const wantsEn = Str.includes('"en"')(prompt);
      const isRecipe = Str.includes("Entity kind: recipe")(prompt);
      const nameMatch = entityNamePattern.exec(prompt);
      const name = nameMatch?.[1] ?? "Item";
      if (isRecipe) {
        return encodeJson({
          detectedLocale: "cs",
          translations: wantsEn
            ? { cs: name, uk: "Гуляш", en: "Goulash" }
            : { cs: name, uk: "Гуляш" },
          concept: {
            action: "create",
            slug: "goulash",
            canonicalSubject: "beef goulash",
            visualBrief: "Bowl of beef goulash",
          },
        });
      }
      return encodeJson({
        detectedLocale: "cs",
        translations: wantsEn
          ? { cs: name, uk: `${name} UK`, en: `${name} EN` }
          : { cs: name, uk: `${name} UK` },
        concept: {
          action: "create",
          slug: `item-${analyzeCalls}`,
          canonicalSubject: name,
          visualBrief: `Studio shot of ${name}`,
        },
      });
    },
    generateImage: () => {
      imageCalls += 1;
      if (failImages > 0) {
        failImages -= 1;
        return Promise.reject(new OpenAI.APIError(503, {}, "provider-down", new Headers()));
      }
      return Promise.resolve(png);
    },
    editImage: ({ size }) => {
      imageCalls += 1;
      if (failImages > 0 || (failHero && size === "1536x1024")) {
        failImages -= 1;
        return Promise.reject(new OpenAI.APIError(503, {}, "provider-down", new Headers()));
      }
      return Promise.resolve(png);
    },
  };

  const program = Effect.gen(function* () {
    // Anchor TestClock at 2026-12-18T12:00:00Z.
    yield* TestClock.setTime(Date.UTC(2026, 11, 18, 12, 0, 0));
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectory({ prefix: "namko-enrich-reg-" });
    const baseLayer = Layer.mergeAll(
      pgliteLayer,
      PhotoFiles.directory(dir),
      Layer.succeed(EnrichmentProviders, makeEnrichmentProviders({ openai })),
      SecureRandom.layerWebCrypto,
      Digest.layerWebCrypto,
    );
    const householdLayer = Household.layer.pipe(Layer.provideMerge(baseLayer));
    const runtimeLayer = Layer.mergeAll(
      Sync.layer,
      Enrichment.customLayer({
        debounceMs: 0,
        retryBackoffMs: 15_000,
        leaseMs: 60_000,
        failedRetryCooldownMs: 300_000,
        runBackground: false,
      }),
    ).pipe(Layer.provideMerge(householdLayer));

    return yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const household = yield* Household;
      const sync = yield* Sync;
      const enrichment = yield* Enrichment;

      yield* sql`INSERT INTO "user" (id, name, email, email_verified) VALUES ('u-root', 'Root', ${rootEmail}, true)`;
      yield* sql`INSERT INTO household_seed (email) VALUES (${rootEmail})`;
      const status = yield* household.status(rootViewer);
      if (status.status !== "active") return yield* Effect.die("expected active root");
      const membership = status.membership;

      // Seed one ingredient and one recipe.
      yield* sync.push(rootViewer, {
        membership,
        operations: [
          {
            v: 1,
            id: "r-op-1",
            membership,
            trip: 0,
            at: 1000,
            kind: "add",
            item: "i-milk",
            name: "Mléko",
            unit: "l",
            amount: 1,
          },
          {
            v: 1,
            id: "r-op-2",
            membership,
            trip: 0,
            at: 1001,
            kind: "recipe",
            recipe: "r-goulash",
            base: "",
            name: "Guláš",
            ingredients: [{ item: "i-milk", name: "Mléko", amount: 1, unit: "l" }],
          },
        ],
      });
      yield* enrichment.syncFromLog();
      yield* drainWorker;

      // R1: Renaming immediately hides stale translation even when AI is paused.
      yield* enrichment.updateSettings(rootViewer, { membership, enabled: false });
      yield* sync.push(rootViewer, {
        membership,
        operations: [
          {
            v: 1,
            id: "r-op-3",
            membership,
            trip: 0,
            at: 2000,
            kind: "set",
            item: "i-milk",
            name: "Mléko polotučné",
            unit: "",
            amount: null,
            photoOnly: true,
          },
        ],
      });
      const renamedManifest = yield* enrichment.manifest(rootViewer, membership);
      if (renamedManifest === "unchanged") return yield* Effect.die("expected manifest");
      expect(renamedManifest.translations[entityKey("ingredient", "i-milk")]).toBeUndefined();
      expect(
        localizedEntityName(renamedManifest, "ingredient", "i-milk", "Mléko polotučné", "cs"),
      ).toBe("Mléko polotučné");
      yield* enrichment.updateSettings(rootViewer, { membership, enabled: true });
      yield* enrichment.syncFromLog();
      yield* drainWorker;

      // R4b: Adding a new locale + concurrent unrelated push routes to backfill without re-imaging recipes.
      const imagesBeforeLocaleAdd = imageCalls;
      const [beforeConcepts] = yield* sql<{ count: string }>`
        SELECT count(*)::text AS count FROM visual_concept WHERE kind = 'recipe'`;
      yield* enrichment.updateSettings(rootViewer, {
        membership,
        locales: ["cs", "uk", "en"],
      });
      yield* sync.push(rootViewer, {
        membership,
        operations: [
          {
            v: 1,
            id: "r-op-4",
            membership,
            trip: 0,
            at: 3000,
            kind: "add",
            item: "i-salt",
            name: "Sůl",
            unit: "g",
            amount: 5,
          },
        ],
      });
      yield* enrichment.syncFromLog();
      yield* drainWorker;
      const [afterConcepts] = yield* sql<{ count: string }>`
        SELECT count(*)::text AS count FROM visual_concept WHERE kind = 'recipe'`;
      expect(afterConcepts?.count).toBe(beforeConcepts?.count);
      // Only i-salt generated images (profile + icon, texture deferred); recipe did NOT re-image.
      expect(imageCalls - imagesBeforeLocaleAdd).toBe(2);

      // R2: A job left `running` is reclaimed once its lease expires.
      yield* sync.push(rootViewer, {
        membership,
        operations: [
          {
            v: 1,
            id: "r-op-5",
            membership,
            trip: 0,
            at: 4000,
            kind: "add",
            item: "i-stale",
            name: "Máslo",
            unit: "g",
            amount: 250,
          },
        ],
      });
      yield* enrichment.syncFromLog();
      yield* sql`UPDATE enrichment_job SET status = 'running' WHERE entity_id = 'i-stale'`;
      // Before lease expiry, worker does not steal the job.
      const beforeLease = yield* enrichment.processNext();
      expect(beforeLease).toBe(false);
      // Advance past leaseMs (60s) -> worker reclaims and completes the job.
      yield* TestClock.adjust("65 seconds");
      yield* drainWorker;
      const [reclaimed] = yield* sql<{ status: string }>`
        SELECT status FROM enrichment_job WHERE entity_id = 'i-stale' AND kind = 'analyze'`;
      expect(reclaimed?.status).toBe("done");

      // R6: An edit pushed while `analyze` is running triggers automatic requeue with the new name.
      yield* sync.push(rootViewer, {
        membership,
        operations: [
          {
            v: 1,
            id: "r-op-6",
            membership,
            trip: 0,
            at: 5000,
            kind: "add",
            item: "i-race",
            name: "Sýr",
            unit: "g",
            amount: 100,
          },
        ],
      });
      yield* enrichment.syncFromLog();
      const pushMidRun = Effect.gen(function* () {
        yield* sync.push(rootViewer, {
          membership,
          operations: [
            {
              v: 1,
              id: "r-op-7",
              membership,
              trip: 0,
              at: 5001,
              kind: "set",
              item: "i-race",
              name: "Sýr eidam",
              unit: "",
              amount: null,
              photoOnly: true,
            },
          ],
        });
        yield* enrichment.syncFromLog();
      });
      const services = yield* Effect.context<SqlClient.SqlClient | Sync | Enrichment>();
      onRunningAnalyze = () => Effect.runPromiseWith(services)(pushMidRun);
      yield* drainWorker;
      const afterRace = yield* enrichment.manifest(rootViewer, membership);
      if (afterRace === "unchanged") return yield* Effect.die("expected manifest after race");
      expect(afterRace.translations[entityKey("ingredient", "i-race")]?.["uk"]).toBe(
        "Sýr eidam UK",
      );

      // R5: Missing profile file on disk does NOT crash with a defect; worker recovers and regenerates cleanly.
      const saltBinding = afterRace.entities[entityKey("ingredient", "i-salt")];
      const saltConceptId = saltBinding?.conceptId ?? "";
      const saltConcept = afterRace.concepts[saltConceptId];
      const saltSha = saltConcept?.variants.profile?.sha256 ?? "";
      yield* fs.remove(`${dir}/${saltSha}`);
      // Force a non-forced concept_assets run so ensureProfileBytes hits files.read(saltSha) and recovers cleanly.
      yield* sql`UPDATE asset_variant SET status = 'failed' WHERE concept_id = ${saltConceptId} AND variant = 'icon'`;
      yield* sql`INSERT INTO enrichment_job (id, kind, dedupe_key, entity_kind, entity_id, concept_id, payload, priority, status, not_before)
        VALUES ('j-r5-missing-profile', 'concept_assets', ${`assets:${saltConceptId}`}, 'ingredient', 'i-salt', ${saltConceptId}, '{}'::jsonb, 90, 'pending', '2020-01-01T00:00:00Z'::timestamp)`;
      yield* drainWorker;
      const afterRegen = yield* enrichment.manifest(rootViewer, membership);
      if (afterRegen === "unchanged") return yield* Effect.die("expected manifest after regen");
      expect(afterRegen.entities[entityKey("ingredient", "i-salt")]?.status).toBe("ready");

      // R8: Provider outage backs off via not_before, marks variants failed after 3 attempts, and auto-recovers after cooldown.
      failImages = 10;
      yield* sync.push(rootViewer, {
        membership,
        operations: [
          {
            v: 1,
            id: "r-op-8",
            membership,
            trip: 0,
            at: 6000,
            kind: "add",
            item: "i-outage",
            name: "Pepř",
            unit: "g",
            amount: 50,
          },
        ],
      });
      yield* enrichment.syncFromLog();
      // 1) analyze succeeds and queues concept_assets.
      const s1 = yield* enrichment.processNext();
      expect(s1).toBe(true);
      // 2) concept_assets attempt 1 fails -> backed off by 15s (immediate next poll returns false).
      const s2 = yield* enrichment.processNext();
      expect(s2).toBe(true);
      const s2Wait = yield* enrichment.processNext();
      expect(s2Wait).toBe(false);
      // 3) Advance 16s -> attempt 2 fails -> backed off by 30s.
      yield* TestClock.adjust("16 seconds");
      const s3 = yield* enrichment.processNext();
      expect(s3).toBe(true);
      const s3Wait = yield* enrichment.processNext();
      expect(s3Wait).toBe(false);
      // 4) Advance 31s -> attempt 3 fails terminally -> ALL eager variants marked failed (never stuck pending).
      yield* TestClock.adjust("31 seconds");
      const s4 = yield* enrichment.processNext();
      expect(s4).toBe(true);
      const afterOutage = yield* enrichment.manifest(rootViewer, membership);
      if (afterOutage === "unchanged") return yield* Effect.die("expected outage manifest");
      expect(afterOutage.entities[entityKey("ingredient", "i-outage")]?.status).toBe("failed");
      // 5) Provider recovers; after failedRetryCooldownMs (5m), worker automatically retries and finishes!
      failImages = 0;
      yield* TestClock.adjust("305 seconds");
      yield* drainWorker;
      const afterRecovery = yield* enrichment.manifest(rootViewer, membership);
      if (afterRecovery === "unchanged") return yield* Effect.die("expected recovered manifest");
      expect(afterRecovery.entities[entityKey("ingredient", "i-outage")]?.status).toBe("ready");

      // A day-long outage backs off instead of calling the provider every cooldown.
      failImages = Number.POSITIVE_INFINITY;
      yield* sync.push(rootViewer, {
        membership,
        operations: [
          {
            v: 1,
            id: "r-op-long-outage",
            membership,
            trip: 0,
            at: 6500,
            kind: "add",
            item: "i-long-outage",
            name: "Kmín",
            unit: "g",
            amount: 50,
          },
        ],
      });
      yield* enrichment.syncFromLog();
      const beforeOutage = imageCalls;
      for (let minute = 0; minute < 24 * 60; minute += 5) {
        yield* drainWorker;
        yield* TestClock.adjust("5 minutes");
      }
      // Without backoff this exceeds 200 calls. Growing waits leave about ten rounds of three.
      expect(imageCalls - beforeOutage).toBeGreaterThan(6);
      expect(imageCalls - beforeOutage).toBeLessThanOrEqual(36);
      failImages = 0;
      yield* TestClock.adjust("6 hours");
      yield* drainWorker;
      const afterLongOutage = yield* enrichment.manifest(rootViewer, membership);
      if (afterLongOutage === "unchanged") return yield* Effect.die("expected recovered manifest");
      expect(afterLongOutage.entities[entityKey("ingredient", "i-long-outage")]?.status).toBe(
        "ready",
      );

      // Unrelated edits during an analysis outage neither restart nor speed up the retries.
      const setAmount = (item: string, name: string, step: number) =>
        sync
          .push(rootViewer, {
            membership,
            operations: [
              {
                v: 1,
                id: `r-op-outage-${item}-${step}`,
                membership,
                trip: 0,
                at: 6600 + step,
                kind: "add",
                item,
                name,
                unit: "g",
                amount: 1,
              },
            ],
          })
          .pipe(Effect.andThen(enrichment.syncFromLog()));
      failAnalyze = true;
      yield* setAmount("i-analyze-outage", "Kurkuma", 0);
      const beforeAnalyzeOutage = analyzeCalls;
      for (let step = 1; step <= 24 * 6; step += 1) {
        yield* drainWorker;
        yield* setAmount("i-milk", "Mléko", step);
        yield* TestClock.adjust("10 minutes");
      }
      expect(analyzeCalls - beforeAnalyzeOutage).toBeGreaterThan(6);
      expect(analyzeCalls - beforeAnalyzeOutage).toBeLessThanOrEqual(36);
      // A real change to the failing item still runs at once.
      failAnalyze = false;
      yield* setAmount("i-analyze-outage", "Kurkuma mletá", 1000);
      yield* drainWorker;
      const afterAnalyzeOutage = yield* enrichment.manifest(rootViewer, membership);
      if (afterAnalyzeOutage === "unchanged") return yield* Effect.die("expected manifest");
      expect(afterAnalyzeOutage.entities[entityKey("ingredient", "i-analyze-outage")]?.status).toBe(
        "ready",
      );

      // A forced redraw keeps its finished images while one variant keeps failing.
      const drawn = () =>
        Effect.map(
          sql<{ operation: string; n: number }>`SELECT operation, count(*)::int AS n
          FROM ai_usage_ledger WHERE operation IN ('profile', 'hero', 'icon') GROUP BY operation`,
          (rows) => Record.fromIterableWith(rows, (row) => [row.operation, row.n]),
        );
      const beforeRedraw = yield* drawn();
      failHero = true;
      yield* enrichment.regenerate(rootViewer, {
        membership,
        entityKind: "recipe",
        entityId: "r-goulash",
      });
      for (let step = 0; step < 24 * 6; step += 1) {
        yield* drainWorker;
        yield* TestClock.adjust("10 minutes");
      }
      failHero = false;
      yield* TestClock.adjust("6 hours");
      yield* drainWorker;
      const afterRedraw = yield* drawn();
      for (const operation of ["profile", "hero", "icon"])
        expect((afterRedraw[operation] ?? 0) - (beforeRedraw[operation] ?? 0)).toBe(1);

      // R3: Budget-paused job automatically resumes when the calendar month rolls over.
      const spendNow = yield* enrichment.getSettings(rootViewer, membership);
      yield* enrichment.updateSettings(rootViewer, {
        membership,
        monthlyCapMicrousd: spendNow.spentMicrousd,
      });
      yield* sync.push(rootViewer, {
        membership,
        operations: [
          {
            v: 1,
            id: "r-op-9",
            membership,
            trip: 0,
            at: 7000,
            kind: "add",
            item: "i-rollover",
            name: "Cukr",
            unit: "kg",
            amount: 1,
          },
        ],
      });
      yield* enrichment.syncFromLog();
      yield* drainWorker;
      const [pausedRow] = yield* sql<{ status: string }>`
        SELECT status FROM enrichment_job WHERE entity_id = 'i-rollover'`;
      expect(pausedRow?.status).toBe("paused_budget");

      // Allow only analysis. The old worker also queued a texture before the image budget ran out.
      yield* enrichment.updateSettings(rootViewer, {
        membership,
        monthlyCapMicrousd: spendNow.spentMicrousd + conservativeCostMicrousd("analyze"),
      });
      const beforePause = imageCalls;
      yield* drainWorker;
      const [assets] = yield* sql<{ status: string }>`
        SELECT status FROM enrichment_job WHERE entity_id = 'i-rollover' AND kind = 'concept_assets'`;
      expect(assets?.status).toBe("paused_budget");
      expect(imageCalls).toBe(beforePause);
      yield* sql`INSERT INTO asset_variant (concept_id, variant, status)
        SELECT concept_id, 'texture', 'pending' FROM entity_visual WHERE entity_id = 'i-rollover'`;

      // Roll TestClock into January 2027 (next UTC month) -> spend resets to 0 and paused job resumes automatically!
      yield* TestClock.setTime(Date.UTC(2027, 0, 2, 12, 0, 0));
      yield* drainWorker;
      const afterRollover = yield* enrichment.manifest(rootViewer, membership);
      if (afterRollover === "unchanged") return yield* Effect.die("expected rollover manifest");
      expect(afterRollover.entities[entityKey("ingredient", "i-rollover")]?.status).toBe("ready");
      expect(imageCalls - beforePause).toBe(2);
      expect(analyzeCalls).toBeGreaterThan(0);
    }).pipe(
      Effect.provide(runtimeLayer),
      Effect.ensuring(fs.remove(dir, { recursive: true }).pipe(Effect.ignore)),
    );
  }).pipe(Effect.scoped, Effect.provide([BunServices.layer, TestClock.layer()]));

  await Effect.runPromise(program);
}, 30000);
