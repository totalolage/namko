import { enrichmentChannel, Notifications, syncChannel } from "@namko/db";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import * as SqlClient from "effect/sql/SqlClient";
import {
  type AssetVariantName,
  type EnrichmentSettingsResponse,
  type EntityKind,
  eagerVariantsFor,
  entityKey,
  normalizeConceptKey,
  type RegenerateRequest,
  type UpdateSettingsRequest,
} from "../../../../packages/core/src/enrichment";
import { project } from "../../../../packages/core/src/list";
import { Operation } from "../../../../packages/core/src/operations";
import type { Viewer } from "../auth/identity";
import { bindTo } from "../context";
import { Household } from "../household/service";
import { invalid, membershipError, notFound } from "../http/errors";
import { PhotoFiles } from "../photos/service";
import {
  type ExistingConceptSummary,
  estimatedConceptCostMicrousd,
  estimatedCostMicrousd,
  promptVersion,
  styleVersion,
} from "./prompts";
import { EnrichmentProviders, type ProviderUsage } from "./providers";
import {
  bumpRevision,
  type ClaimedJob,
  claimNextJob,
  enqueueJob,
  ensureSettings,
  finishJob,
  loadManifest,
  markVariantFailed,
  monthKey,
  readMonthSpend,
  readSettings,
  recordUsages,
  resumeBudgetPausedJobs,
  saveReadyVariant,
  upsertPendingVariants,
  upsertTranslations,
} from "./store";

export const EnrichmentSignal = Schema.Struct({ revision: Schema.Int });
export type EnrichmentSignal = typeof EnrichmentSignal.Type;
const decodeSignal = Schema.decodeUnknownOption(Schema.fromJsonString(EnrichmentSignal));
const decodeOperation = Schema.decodeUnknownOption(Operation);

const shaPattern = /^[0-9a-f]{64}$/u;
const maxAttempts = 3;
const defaultDebounceMs = 45_000;
const priorityManual = 100;
const priorityRecipe = 70;
const priorityIngredient = 50;
const priorityBackfill = 20;

const encodeFingerprintJson = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      kind: Schema.String,
      name: Schema.String,
      ingredients: Schema.Array(Schema.String),
      styleVersion: Schema.Int,
    }),
  ),
);
const encodeLocalesJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));

const fingerprint = Effect.fn("Enrichment.fingerprint")(function* (
  kind: EntityKind,
  name: string,
  ingredients: readonly string[],
) {
  const digest = yield* Digest.Digest;
  const sorted = Arr.sort(
    Arr.map(ingredients, (item) => Str.trim(item)),
    Order.String,
  );
  const raw = yield* encodeFingerprintJson({
    kind,
    name: Str.trim(name),
    ingredients: sorted,
    styleVersion,
  }).pipe(Effect.orDie);
  return yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(raw)).pipe(Effect.orDie);
});

interface ProjectedEntity {
  readonly kind: EntityKind;
  readonly id: string;
  readonly name: string;
  readonly ingredients: readonly string[];
}

const projectCurrentEntities = Effect.fn("Enrichment.projectCurrentEntities")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ seq: string | number; body: unknown }>`
    SELECT seq, body FROM sync_operation ORDER BY seq ASC`;
  const ops = Arr.getSomes(Arr.map(rows, (row) => decodeOperation(row.body)));
  const maxSeq = Option.match(Arr.last(rows), {
    onNone: () => 0,
    onSome: (row) => Number(row.seq),
  });
  const state = project(ops);
  const items: ProjectedEntity[] = Arr.map([...state.catalog.entries()], ([id, name]) => ({
    kind: "ingredient",
    id,
    name,
    ingredients: [],
  }));
  const recipes: ProjectedEntity[] = Arr.map(state.recipes, (recipe) => ({
    kind: "recipe",
    id: recipe.recipe,
    name: recipe.name,
    ingredients: Arr.dedupe(Arr.map(recipe.ingredients, (line) => line.name)),
  }));
  return { maxSeq, entities: [...items, ...recipes] } as const;
});

const needsEntitySync = Effect.fn("Enrichment.needsEntitySync")(function* (input: {
  readonly entity: ProjectedEntity;
  readonly fp: string;
  readonly locales: readonly string[];
}) {
  const sql = yield* SqlClient.SqlClient;
  const [binding] = yield* sql<{ input_fingerprint: string }>`
    SELECT input_fingerprint FROM entity_visual
    WHERE entity_kind = ${input.entity.kind} AND entity_id = ${input.entity.id}`;
  if (binding === undefined || binding.input_fingerprint !== input.fp) return true;
  const translations = yield* sql<{ locale: string; source_hash: string }>`
    SELECT locale, source_hash FROM entity_translation
    WHERE entity_kind = ${input.entity.kind} AND entity_id = ${input.entity.id}`;
  const validLocales = new Set(
    Arr.flatMap(translations, (row) => (row.source_hash === input.fp ? [row.locale] : [])),
  );
  return !Arr.every(input.locales, (locale) => validLocales.has(locale));
});

const enqueueLocaleBackfills = Effect.fn("Enrichment.enqueueLocaleBackfills")(function* (
  locales: readonly string[],
) {
  const random = yield* SecureRandom.SecureRandom;
  const now = yield* Clock.currentTimeMillis;
  const { entities } = yield* projectCurrentEntities();
  for (const entity of entities) {
    if (Str.trim(entity.name) === "") continue;
    const fp = yield* fingerprint(entity.kind, entity.name, entity.ingredients);
    const id = yield* random.uuidV4();
    yield* enqueueJob({
      id,
      kind: "backfill_locale",
      dedupeKey: `backfill:${entityKey(entity.kind, entity.id)}`,
      entityKind: entity.kind,
      entityId: entity.id,
      payload: {
        name: entity.name,
        ingredients: entity.ingredients,
        inputFingerprint: fp,
        missingLocales: locales,
      },
      priority: priorityBackfill,
      notBeforeMs: now,
    });
  }
});

const syncFromLog = (debounceMs: number) =>
  Effect.fn("Enrichment.syncFromLog")(function* () {
    const sql = yield* SqlClient.SqlClient;
    const random = yield* SecureRandom.SecureRandom;
    yield* ensureSettings();
    const { settings } = yield* readSettings();
    const [cursor] = yield* sql<{ last_seq: string | number }>`
      SELECT last_seq FROM enrichment_cursor WHERE singleton = true`;
    const lastSeq = Number(cursor?.last_seq ?? 0);
    const [latestRow] = yield* sql<{ max_seq: string | number }>`
      SELECT coalesce(max(seq), 0)::bigint AS max_seq FROM sync_operation`;
    const latestSeq = Number(latestRow?.max_seq ?? 0);
    if (latestSeq <= lastSeq) return 0;

    const { maxSeq, entities } = yield* projectCurrentEntities();
    const now = yield* Clock.currentTimeMillis;
    let queued = 0;
    for (const entity of entities) {
      if (Str.trim(entity.name) === "") continue;
      const fp = yield* fingerprint(entity.kind, entity.name, entity.ingredients);
      const changed = yield* needsEntitySync({ entity, fp, locales: settings.locales });
      if (!changed) continue;
      const id = yield* random.uuidV4();
      yield* enqueueJob({
        id,
        kind: "analyze",
        dedupeKey: `analyze:${entityKey(entity.kind, entity.id)}`,
        entityKind: entity.kind,
        entityId: entity.id,
        payload: { name: entity.name, ingredients: entity.ingredients, inputFingerprint: fp },
        priority: entity.kind === "recipe" ? priorityRecipe : priorityIngredient,
        notBeforeMs: now + debounceMs,
      });
      queued += 1;
    }
    yield* sql`UPDATE enrichment_cursor SET last_seq = ${maxSeq}, updated_at = now() WHERE singleton = true`;
    return queued;
  });

const ensureUniqueSlug = Effect.fn("Enrichment.ensureUniqueSlug")(function* (
  kind: EntityKind,
  rawSlug: string,
  suffix: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const cleaned = Str.trim(
    Str.replace(/^-+|-+$/gu, "")(Str.replace(/[^a-z0-9-]+/gu, "-")(Str.toLowerCase(rawSlug))),
  );
  const base = cleaned === "" ? "item" : Str.slice(0, 96)(cleaned);
  const [clash] = yield* sql<{ id: string }>`
    SELECT id FROM visual_concept WHERE kind = ${kind} AND slug = ${base}`;
  return clash === undefined ? base : `${base}-${Str.slice(0, 8)(suffix)}`;
});

const existingIngredientConcepts = Effect.fn("Enrichment.existingIngredientConcepts")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    id: string;
    slug: string;
    canonical_subject: string;
    visual_brief: string;
  }>`SELECT id, slug, canonical_subject, visual_brief FROM visual_concept WHERE kind = 'ingredient' ORDER BY created_at ASC LIMIT 400`;
  return Arr.map(
    rows,
    (row): ExistingConceptSummary => ({
      id: row.id,
      slug: row.slug,
      canonicalSubject: row.canonical_subject,
      visualBrief: row.visual_brief,
    }),
  );
});

const createConcept = Effect.fn("Enrichment.createConcept")(function* (input: {
  readonly kind: EntityKind;
  readonly slug: string;
  readonly canonicalSubject: string;
  readonly visualBrief: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const id = yield* random.uuidV4();
  const slug = yield* ensureUniqueSlug(input.kind, input.slug, id);
  yield* sql`INSERT INTO visual_concept (id, kind, slug, canonical_subject, visual_brief, style_version)
    VALUES (${id}, ${input.kind}, ${slug}, ${input.canonicalSubject}, ${input.visualBrief}, ${styleVersion})`;
  return id;
});

const hasMissingVariants = Effect.fn("Enrichment.hasMissingVariants")(function* (
  conceptId: string,
  variants: readonly AssetVariantName[],
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ variant: string; status: string }>`
    SELECT variant, status FROM asset_variant WHERE concept_id = ${conceptId}`;
  const ready = new Set(Arr.flatMap(rows, (r) => (r.status === "ready" ? [r.variant] : [])));
  return Arr.some(variants, (v) => !ready.has(v));
});

const resolveConceptForEntity = Effect.fn("Enrichment.resolveConceptForEntity")(function* (input: {
  readonly kind: EntityKind;
  readonly entityId: string;
  readonly name: string;
  readonly detach: boolean;
  readonly decision:
    | { readonly action: "reuse"; readonly conceptId: string }
    | {
        readonly action: "create";
        readonly slug: string;
        readonly canonicalSubject: string;
        readonly visualBrief: string;
      };
}) {
  const sql = yield* SqlClient.SqlClient;
  const normalized = normalizeConceptKey(input.name);
  const [current] = yield* sql<{ concept_id: string; source: string }>`
    SELECT concept_id, source FROM entity_visual
    WHERE entity_kind = ${input.kind} AND entity_id = ${input.entityId}`;

  if (current !== undefined && current.source === "manual" && !input.detach) {
    return current.concept_id;
  }

  // Layer 1 fast alias lookup for ingredients unless user explicitly detached.
  if (input.kind === "ingredient" && !input.detach && normalized !== "") {
    const [alias] = yield* sql<{ concept_id: string }>`
      SELECT concept_id FROM concept_alias WHERE normalized_key = ${normalized}`;
    if (alias !== undefined) return alias.concept_id;
  }

  if (input.kind === "ingredient" && !input.detach && input.decision.action === "reuse") {
    const [found] = yield* sql<{ id: string }>`
      SELECT id FROM visual_concept WHERE id = ${input.decision.conceptId} AND kind = 'ingredient'`;
    if (found !== undefined) {
      if (normalized !== "") {
        yield* sql`INSERT INTO concept_alias (normalized_key, concept_id)
          VALUES (${normalized}, ${found.id}) ON CONFLICT (normalized_key) DO NOTHING`;
      }
      return found.id;
    }
  }

  const created =
    input.decision.action === "create"
      ? yield* createConcept({
          kind: input.kind,
          slug: input.decision.slug,
          canonicalSubject: input.decision.canonicalSubject,
          visualBrief: input.decision.visualBrief,
        })
      : yield* createConcept({
          kind: input.kind,
          slug: normalized || input.name,
          canonicalSubject: input.name,
          visualBrief: input.name,
        });

  if (input.kind === "ingredient" && !input.detach && normalized !== "") {
    yield* sql`INSERT INTO concept_alias (normalized_key, concept_id)
      VALUES (${normalized}, ${created}) ON CONFLICT (normalized_key) DO NOTHING`;
  }
  return created;
});

const bindAndQueueConceptAssets = Effect.fn("Enrichment.bindAndQueueConceptAssets")(
  function* (input: {
    readonly job: ClaimedJob;
    readonly kind: EntityKind;
    readonly entityId: string;
    readonly name: string;
    readonly fp: string;
    readonly decision:
      | { readonly action: "reuse"; readonly conceptId: string }
      | {
          readonly action: "create";
          readonly slug: string;
          readonly canonicalSubject: string;
          readonly visualBrief: string;
        };
  }) {
    const sql = yield* SqlClient.SqlClient;
    const random = yield* SecureRandom.SecureRandom;
    const detach = input.job.payload.detach === true;
    const conceptId = yield* resolveConceptForEntity({
      kind: input.kind,
      entityId: input.entityId,
      name: input.name,
      detach,
      decision: input.decision,
    });
    const source = detach ? "manual" : "auto";
    yield* sql`INSERT INTO entity_visual (entity_kind, entity_id, concept_id, source, input_fingerprint, instructions)
    VALUES (${input.kind}, ${input.entityId}, ${conceptId}, ${source}, ${input.fp}, ${input.job.payload.instructions ?? null})
    ON CONFLICT (entity_kind, entity_id)
    DO UPDATE SET
      concept_id = EXCLUDED.concept_id,
      source = CASE WHEN ${detach} THEN 'manual' ELSE entity_visual.source END,
      input_fingerprint = EXCLUDED.input_fingerprint,
      instructions = COALESCE(EXCLUDED.instructions, entity_visual.instructions),
      updated_at = now()`;

    const eager = eagerVariantsFor(input.kind);
    const force = input.job.payload.forceRegenerate === true || detach;
    const needAssets = force || (yield* hasMissingVariants(conceptId, eager));
    if (!needAssets) return;
    yield* upsertPendingVariants(conceptId, eager, force);
    const assetJobId = yield* random.uuidV4();
    const now = yield* Clock.currentTimeMillis;
    yield* enqueueJob({
      id: assetJobId,
      kind: "concept_assets",
      dedupeKey: `assets:${conceptId}`,
      entityKind: input.kind,
      entityId: input.entityId,
      conceptId,
      payload: {
        ingredients: input.job.payload.ingredients,
        instructions: input.job.payload.instructions,
        forceRegenerate: force,
      },
      priority: input.job.priority,
      notBeforeMs: now,
    });
  },
);

const runAnalyzeJob = Effect.fn("Enrichment.runAnalyzeJob")(function* (
  job: ClaimedJob,
  month: string,
) {
  const random = yield* SecureRandom.SecureRandom;
  const providers = yield* EnrichmentProviders;
  const { settings } = yield* readSettings();
  const kind = job.entityKind;
  const entityId = job.entityId;
  const name = job.payload.name ?? "";
  if (kind === null || entityId === null || Str.trim(name) === "") {
    return yield* finishJob(job.id, "failed", "missing-entity");
  }
  const spent = yield* readMonthSpend(month);
  if (spent + estimatedCostMicrousd("openai", "analyze") > settings.monthlyCapMicrousd) {
    return yield* finishJob(job.id, "paused_budget", "monthly-cap-reached");
  }
  const existing = kind === "ingredient" ? yield* existingIngredientConcepts() : [];
  const analyzed = yield* providers
    .analyze(
      {
        kind,
        name,
        ingredients: job.payload.ingredients ?? [],
        locales: settings.locales,
        existingConcepts: existing,
      },
      { geminiFallback: settings.geminiFallback },
    )
    .pipe(Effect.result);
  if (analyzed._tag === "Failure") {
    const nextStatus =
      analyzed.failure.reason === "quota" || job.attempts >= maxAttempts ? "failed" : "pending";
    return yield* finishJob(job.id, nextStatus, analyzed.failure.reason);
  }
  const { result, usage } = analyzed.success;
  yield* recordUsages({ month, jobId: job.id, usages: [usage], nextId: () => random.uuidV4() });
  const fp =
    job.payload.inputFingerprint ?? (yield* fingerprint(kind, name, job.payload.ingredients ?? []));
  yield* upsertTranslations({
    entityKind: kind,
    entityId,
    sourceHash: fp,
    detectedLocale: result.detectedLocale,
    translations: result.translations,
  });
  if (job.kind !== "backfill_locale") {
    yield* bindAndQueueConceptAssets({
      job,
      kind,
      entityId,
      name,
      fp,
      decision: result.concept,
    });
  }
  yield* finishJob(job.id, "done");
  yield* bumpRevision();
});

const storeGeneratedVariant = Effect.fn("Enrichment.storeGeneratedVariant")(function* (input: {
  readonly conceptId: string;
  readonly variant: AssetVariantName;
  readonly bytes: Uint8Array;
  readonly contentType: string;
  readonly width: number;
  readonly height: number;
  readonly provider: string;
}) {
  const files = yield* PhotoFiles;
  const digest = yield* Digest.Digest;
  const sha256 = yield* digest.digestHex(Digest.sha256, input.bytes).pipe(Effect.orDie);
  yield* files.write(sha256, input.bytes).pipe(Effect.orDie);
  yield* saveReadyVariant({
    conceptId: input.conceptId,
    variant: input.variant,
    sha256,
    contentType: input.contentType,
    width: input.width,
    height: input.height,
    size: input.bytes.length,
    provider: input.provider,
    promptVersion,
  });
  return sha256;
});

const persistDerivative = Effect.fn("Enrichment.persistDerivative")(function* (input: {
  readonly month: string;
  readonly jobId: string;
  readonly conceptId: string;
  readonly variant: AssetVariantName;
  readonly generated: {
    readonly bytes: Uint8Array;
    readonly contentType: string;
    readonly width: number;
    readonly height: number;
    readonly provider: string;
    readonly usages: readonly ProviderUsage[];
  };
}) {
  const random = yield* SecureRandom.SecureRandom;
  yield* recordUsages({
    month: input.month,
    jobId: input.jobId,
    usages: input.generated.usages,
    nextId: () => random.uuidV4(),
  });
  yield* storeGeneratedVariant({
    conceptId: input.conceptId,
    variant: input.variant,
    ...input.generated,
  });
  return "ok" as const;
});

interface ConceptRecord {
  readonly id: string;
  readonly kind: EntityKind;
  readonly canonicalSubject: string;
  readonly visualBrief: string;
}

const ensureProfileBytes = Effect.fn("Enrichment.ensureProfileBytes")(function* (input: {
  readonly job: ClaimedJob;
  readonly month: string;
  readonly concept: ConceptRecord;
  readonly force: boolean;
  readonly geminiFallback: boolean;
}) {
  const sql = yield* SqlClient.SqlClient;
  const files = yield* PhotoFiles;
  const providers = yield* EnrichmentProviders;
  const random = yield* SecureRandom.SecureRandom;
  const [existing] = yield* sql<{ sha256: string | null; status: string }>`
    SELECT sha256, status FROM asset_variant WHERE concept_id = ${input.concept.id} AND variant = 'profile'`;
  if (!input.force && existing?.status === "ready" && existing.sha256 !== null) {
    const bytes = yield* files.read(existing.sha256).pipe(Effect.orDie);
    return Option.some(bytes);
  }
  const drawn = yield* providers
    .generateVariant(
      {
        kind: input.concept.kind,
        variant: "profile",
        canonicalSubject: input.concept.canonicalSubject,
        visualBrief: input.concept.visualBrief,
        ingredients: input.job.payload.ingredients,
        instructions: input.job.payload.instructions,
      },
      { geminiFallback: input.geminiFallback },
    )
    .pipe(Effect.result);
  if (drawn._tag === "Failure") {
    yield* markVariantFailed(input.concept.id, "profile");
    const status =
      drawn.failure.reason === "quota" || input.job.attempts >= maxAttempts ? "failed" : "pending";
    yield* finishJob(input.job.id, status, drawn.failure.reason);
    return Option.none<Uint8Array>();
  }
  yield* recordUsages({
    month: input.month,
    jobId: input.job.id,
    usages: drawn.success.usages,
    nextId: () => random.uuidV4(),
  });
  yield* storeGeneratedVariant({
    conceptId: input.concept.id,
    variant: "profile",
    ...drawn.success,
  });
  yield* bumpRevision();
  return Option.some(drawn.success.bytes);
});

const runConceptAssetsJob = Effect.fn("Enrichment.runConceptAssetsJob")(function* (
  job: ClaimedJob,
  month: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const providers = yield* EnrichmentProviders;
  const { settings } = yield* readSettings();
  const conceptId = job.conceptId;
  if (conceptId === null) return yield* finishJob(job.id, "failed", "missing-concept");

  const [row] = yield* sql<{
    id: string;
    kind: string;
    canonical_subject: string;
    visual_brief: string;
  }>`SELECT id, kind, canonical_subject, visual_brief FROM visual_concept WHERE id = ${conceptId}`;
  if (row === undefined || (row.kind !== "ingredient" && row.kind !== "recipe")) {
    return yield* finishJob(job.id, "failed", "unknown-concept");
  }
  const concept: ConceptRecord = {
    id: row.id,
    kind: row.kind,
    canonicalSubject: row.canonical_subject,
    visualBrief: row.visual_brief,
  };
  const spent = yield* readMonthSpend(month);
  if (spent + estimatedConceptCostMicrousd(concept.kind) > settings.monthlyCapMicrousd) {
    return yield* finishJob(job.id, "paused_budget", "monthly-cap-reached");
  }
  const profileOpt = yield* ensureProfileBytes({
    job,
    month,
    concept,
    force: job.payload.forceRegenerate === true,
    geminiFallback: settings.geminiFallback,
  });
  if (Option.isNone(profileOpt)) return;

  const derivatives = Arr.filter(eagerVariantsFor(concept.kind), (v) => v !== "profile");
  const results = yield* Effect.forEach(
    derivatives,
    (variant) =>
      providers
        .generateVariant(
          {
            kind: concept.kind,
            variant,
            canonicalSubject: concept.canonicalSubject,
            visualBrief: concept.visualBrief,
            ingredients: job.payload.ingredients,
            instructions: job.payload.instructions,
            profileBytes: profileOpt.value,
          },
          { geminiFallback: settings.geminiFallback },
        )
        .pipe(
          Effect.flatMap((generated) =>
            persistDerivative({ month, jobId: job.id, conceptId, variant, generated }),
          ),
          Effect.catch(() =>
            markVariantFailed(conceptId, variant).pipe(Effect.as("failed" as const)),
          ),
        ),
    { concurrency: 3 },
  );
  const anyFailed = Arr.some(results, (r) => r === "failed");
  yield* finishJob(
    job.id,
    anyFailed ? "failed" : "done",
    anyFailed ? "partial-failure" : undefined,
  );
  yield* bumpRevision();
});

const processNext = Effect.fn("Enrichment.processNext")(function* () {
  const providers = yield* EnrichmentProviders;
  if (!providers.configured) return false;
  const { settings } = yield* readSettings();
  if (!settings.enabled) return false;
  const now = yield* Clock.currentTimeMillis;
  const claimed = yield* claimNextJob(now);
  if (Option.isNone(claimed)) return false;
  const job = claimed.value;
  const month = monthKey(now);
  if (job.kind === "concept_assets") {
    yield* runConceptAssetsJob(job, month);
  } else {
    yield* runAnalyzeJob(job, month);
  }
  return true;
});

const readManifestFor = Effect.fn("Enrichment.manifest")(function* (
  viewer: Viewer,
  membership: string,
  since?: number,
) {
  const household = yield* Household;
  yield* household.requireMember(viewer, membership);
  const current = yield* loadManifest();
  if (since !== undefined && since >= current.revision) return "unchanged" as const;
  return current;
});

const readBlobFor = Effect.fn("Enrichment.blob")(function* (viewer: Viewer, sha256: string) {
  const household = yield* Household;
  const sql = yield* SqlClient.SqlClient;
  const files = yield* PhotoFiles;
  const member = yield* household.current(viewer);
  if (member === undefined) return yield* membershipError("not-a-member");
  if (!shaPattern.test(sha256)) return yield* invalid;
  const [row] = yield* sql<{ content_type: string }>`
    SELECT content_type FROM asset_variant
    WHERE sha256 = ${sha256} AND status = 'ready' LIMIT 1`;
  if (row === undefined) return yield* notFound;
  const bytes = yield* files.read(sha256);
  return { bytes, contentType: row.content_type };
});

const queueRegenerateFor = Effect.fn("Enrichment.regenerate")(function* (
  viewer: Viewer,
  request: RegenerateRequest,
) {
  const household = yield* Household;
  const random = yield* SecureRandom.SecureRandom;
  yield* household.requireMember(viewer, request.membership);
  const { entities } = yield* projectCurrentEntities();
  const target = Option.getOrUndefined(
    Arr.findFirst(entities, (e) => e.kind === request.entityKind && e.id === request.entityId),
  );
  if (target === undefined) return yield* notFound;
  const fp = yield* fingerprint(target.kind, target.name, target.ingredients);
  const id = yield* random.uuidV4();
  const now = yield* Clock.currentTimeMillis;
  yield* enqueueJob({
    id,
    kind: "analyze",
    dedupeKey: `analyze:${entityKey(target.kind, target.id)}`,
    entityKind: target.kind,
    entityId: target.id,
    payload: {
      name: target.name,
      ingredients: target.ingredients,
      inputFingerprint: fp,
      instructions: request.instructions,
      detach: request.detach === true,
      forceRegenerate: true,
    },
    priority: priorityManual,
    notBeforeMs: now,
  });
  return { queued: true } as const;
});

const readSettingsFor = Effect.fn("Enrichment.getSettings")(function* (
  viewer: Viewer,
  membership: string,
) {
  const household = yield* Household;
  yield* household.requireMember(viewer, membership);
  const { settings } = yield* readSettings();
  const now = yield* Clock.currentTimeMillis;
  const month = monthKey(now);
  const spentMicrousd = yield* readMonthSpend(month);
  return { settings, month, spentMicrousd } satisfies EnrichmentSettingsResponse;
});

const saveSettingsFor = Effect.fn("Enrichment.updateSettings")(function* (
  viewer: Viewer,
  request: UpdateSettingsRequest,
) {
  const household = yield* Household;
  const sql = yield* SqlClient.SqlClient;
  yield* household.requireMember(viewer, request.membership);
  const before = (yield* readSettings()).settings;
  const locales = request.locales === undefined ? before.locales : Arr.dedupe(request.locales);
  if (locales.length === 0) return yield* invalid;
  const next = {
    enabled: request.enabled ?? before.enabled,
    geminiFallback: request.geminiFallback ?? before.geminiFallback,
    monthlyCapMicrousd: request.monthlyCapMicrousd ?? before.monthlyCapMicrousd,
    locales,
  };
  const localesJson = yield* encodeLocalesJson(next.locales).pipe(Effect.orDie);
  yield* sql`UPDATE household_ai_settings
    SET
      enabled = ${next.enabled},
      gemini_fallback = ${next.geminiFallback},
      monthly_cap_microusd = ${next.monthlyCapMicrousd},
      locales = ${localesJson}::jsonb,
      updated_at = now()
    WHERE singleton = true`;
  const added = Arr.filter(next.locales, (l) => !Arr.contains(before.locales, l));
  if (added.length > 0) yield* enqueueLocaleBackfills(added);
  const resumed =
    (next.enabled && !before.enabled) || next.monthlyCapMicrousd > before.monthlyCapMicrousd;
  if (resumed) yield* resumeBudgetPausedJobs();
  yield* bumpRevision();
  const now = yield* Clock.currentTimeMillis;
  const month = monthKey(now);
  const spentMicrousd = yield* readMonthSpend(month);
  return { settings: next, month, spentMicrousd } satisfies EnrichmentSettingsResponse;
});

const forkBackgroundLoops = Effect.fn("Enrichment.forkBackgroundLoops")(function* (
  hub: PubSub.PubSub<EnrichmentSignal>,
  debounceMs: number,
) {
  const notifications = yield* Notifications;
  yield* notifications.listen(enrichmentChannel).pipe(
    Stream.flatMap((raw) => decodeSignal(raw).pipe(Option.toArray, Stream.fromIterable)),
    Stream.runForEach((sig) => PubSub.publish(hub, sig)),
    Effect.andThen(Effect.sleep("5 seconds")),
    Effect.forever,
    Effect.forkScoped,
  );
  yield* notifications.listen(syncChannel).pipe(
    Stream.runForEach(() => Effect.ignore(syncFromLog(debounceMs)())),
    Effect.andThen(Effect.sleep("5 seconds")),
    Effect.forever,
    Effect.forkScoped,
  );
  yield* Effect.gen(function* () {
    yield* Effect.ignore(syncFromLog(debounceMs)());
    const ran = yield* processNext().pipe(Effect.orElseSucceed(() => false));
    if (!ran) yield* Effect.sleep("5 seconds");
  }).pipe(Effect.forever, Effect.forkScoped);
});

const makeEnrichment = Effect.fn("makeEnrichment")(function* (options: {
  readonly debounceMs: number;
  readonly runBackground: boolean;
}) {
  const context = yield* Effect.context<
    | SqlClient.SqlClient
    | Household
    | PhotoFiles
    | EnrichmentProviders
    | Notifications
    | Digest.Digest
    | SecureRandom.SecureRandom
  >();
  const bind = bindTo(context);
  const hub = yield* PubSub.sliding<EnrichmentSignal>(64);
  if (options.runBackground) yield* forkBackgroundLoops(hub, options.debounceMs);
  return {
    manifest: bind(readManifestFor),
    blob: bind(readBlobFor),
    regenerate: bind(queueRegenerateFor),
    getSettings: bind(readSettingsFor),
    updateSettings: bind(saveSettingsFor),
    syncFromLog: bind(syncFromLog(options.debounceMs)),
    processNext: bind(processNext),
    signals: Stream.fromPubSub(hub),
  } as const;
});

export class Enrichment extends Context.Service<
  Enrichment,
  Effect.Success<ReturnType<typeof makeEnrichment>>
>()("@namko/server/enrichment/service/Enrichment") {
  static readonly layer = Layer.effect(
    Enrichment,
    makeEnrichment({ debounceMs: defaultDebounceMs, runBackground: true }),
  );
  static readonly manualLayer = Layer.effect(
    Enrichment,
    makeEnrichment({ debounceMs: 0, runBackground: false }),
  );
}
