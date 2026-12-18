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
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as SqlClient from "effect/sql/SqlClient";
import { allVariants, entityKey } from "../../../packages/core/src/enrichment";
import type { Viewer } from "../src/auth/identity";
import {
  EnrichmentProviders,
  makeEnrichmentProviders,
  type OpenAIEnrichmentClient,
} from "../src/enrichment/providers";
import { Enrichment } from "../src/enrichment/service";
import { encodePng } from "../src/enrichment/tiling";
import { Household } from "../src/household/service";
import { PhotoFiles } from "../src/photos/service";
import { Sync } from "../src/sync/service";
import { startHarness } from "./harness";

const rootEmail = "root@example.test";
const rootViewer: Viewer = { userId: "u-root", email: rootEmail, name: "Root" };

const tinyPng = () => {
  const pixels = new Uint8Array(16 * 16 * 4).fill(230);
  return Effect.runPromise(encodePng({ width: 16, height: 16, pixels }));
};

const encodeJsonOpt = Schema.encodeOption(Schema.fromJsonString(Schema.Json));
const encodeJson = (value: Schema.Json) => Option.getOrElse(encodeJsonOpt(value), () => "{}");
const existingCreamPattern = /"id":"([^"]+)","slug":"cream"/u;
const entityNamePattern = /\nName: "([^"]+)"/u;

function makeFakeProviders() {
  let imageCalls = 0;
  let analyzeCalls = 0;
  const pngPromise = tinyPng();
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
    generateImage: () => {
      imageCalls += 1;
      return pngPromise;
    },
    editImage: () => {
      imageCalls += 1;
      return pngPromise;
    },
  };
  return {
    layer: Layer.succeed(EnrichmentProviders, makeEnrichmentProviders({ openai })),
    counts: () => ({ analyzeCalls, imageCalls }),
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
      ).toEqual(["icon", "profile", "texture"]);

      // Recipe gets all 4 variants including hero.
      const recipeBinding = manifest.entities[entityKey("recipe", "r-goulash")];
      const recipeConcept = manifest.concepts[recipeBinding?.conceptId ?? ""];
      expect(
        Arr.sort(
          Arr.filter(allVariants, (variant) => recipeConcept?.variants[variant] !== undefined),
          Order.String,
        ),
      ).toEqual(["hero", "icon", "profile", "texture"]);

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
