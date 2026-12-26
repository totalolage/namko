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
  conservativeCostMicrousd,
  type ExistingConceptSummary,
  estimatedConceptCostMicrousd,
  promptVersion,
  styleVersion,
} from "./prompts";
import { EnrichmentProviderError, EnrichmentProviders, type ProviderUsage } from "./providers";
import {
  bumpRevision,
  type ClaimedJob,
  claimNextJob,
  enqueueJob,
  ensureSettings,
  finishJob,
  hasCurrentJob,
  loadManifest,
  markPendingVariantsFailed,
  markVariantFailed,
  monthKey,
  readMonthSpend,
  readSettings,
  reclaimStaleRunningJobs,
  recordUsages,
  requeueCooledDownFailedJobs,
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
const defaultRetryBackoffMs = 15_000;
const defaultLeaseMs = 300_000;
const defaultFailedRetryCooldownMs = 900_000;
const priorityManual = 100;
const priorityRecipe = 70;
const priorityIngredient = 50;
const priorityBackfill = 20;

type ConceptDecision =
  | { readonly action: "reuse"; readonly conceptId: string }
  | {
      readonly action: "create";
      readonly slug: string;
      readonly canonicalSubject: string;
      readonly visualBrief: string;
    };

export interface EnrichmentRuntimeOptions {
  readonly debounceMs: number;
  readonly retryBackoffMs: number;
  readonly leaseMs: number;
  readonly failedRetryCooldownMs: number;
  readonly runBackground: boolean;
}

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

type SyncPlan =
  | { readonly kind: "up_to_date" }
  | { readonly kind: "analyze" }
  | { readonly kind: "backfill"; readonly missing: readonly string[] };

const entitySyncPlan = Effect.fn("Enrichment.entitySyncPlan")(function* (input: {
  readonly entity: ProjectedEntity;
  readonly fp: string;
  readonly locales: readonly string[];
}) {
  const sql = yield* SqlClient.SqlClient;
  const [binding] = yield* sql<{ concept_id: string; input_fingerprint: string }>`
    SELECT concept_id, input_fingerprint FROM entity_visual
    WHERE entity_kind = ${input.entity.kind} AND entity_id = ${input.entity.id}`;
  if (binding === undefined || binding.input_fingerprint !== input.fp) {
    const plan: SyncPlan = { kind: "analyze" };
    return plan;
  }
  const cleanName = Str.trim(input.entity.name);
  const translations = yield* sql<{ locale: string; source_hash: string; source_text: string }>`
    SELECT locale, source_hash, source_text FROM entity_translation
    WHERE entity_kind = ${input.entity.kind} AND entity_id = ${input.entity.id}`;
  const validLocales = new Set(
    Arr.flatMap(translations, (row) =>
      row.source_hash === input.fp &&
      (row.source_text === "" || Str.trim(row.source_text) === cleanName)
        ? [row.locale]
        : [],
    ),
  );
  const missing = Arr.filter(input.locales, (locale) => !validLocales.has(locale));
  const plan: SyncPlan =
    missing.length === 0 ? { kind: "up_to_date" } : { kind: "backfill", missing };
  return plan;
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

const queueEntityFromPlan = Effect.fn("Enrichment.queueEntityFromPlan")(function* (input: {
  readonly entity: ProjectedEntity;
  readonly fp: string;
  readonly plan: SyncPlan;
  readonly nowMs: number;
  readonly debounceMs: number;
}) {
  if (input.plan.kind === "up_to_date") return false;
  const prefix = input.plan.kind === "backfill" ? "backfill" : "analyze";
  const dedupeKey = `${prefix}:${entityKey(input.entity.kind, input.entity.id)}`;
  // Every household edit replans all entities. Unchanged input must not restart a waiting job.
  if (yield* hasCurrentJob(dedupeKey, input.fp)) return false;
  const random = yield* SecureRandom.SecureRandom;
  const id = yield* random.uuidV4();
  if (input.plan.kind === "backfill") {
    yield* enqueueJob({
      id,
      kind: "backfill_locale",
      dedupeKey,
      entityKind: input.entity.kind,
      entityId: input.entity.id,
      payload: {
        name: input.entity.name,
        ingredients: input.entity.ingredients,
        inputFingerprint: input.fp,
        missingLocales: input.plan.missing,
      },
      priority: priorityBackfill,
      notBeforeMs: input.nowMs,
    });
    return true;
  }
  yield* enqueueJob({
    id,
    kind: "analyze",
    dedupeKey,
    entityKind: input.entity.kind,
    entityId: input.entity.id,
    payload: {
      name: input.entity.name,
      ingredients: input.entity.ingredients,
      inputFingerprint: input.fp,
    },
    priority: input.entity.kind === "recipe" ? priorityRecipe : priorityIngredient,
    notBeforeMs: input.nowMs + input.debounceMs,
  });
  return true;
});

const syncFromLog = (options: Pick<EnrichmentRuntimeOptions, "debounceMs">) =>
  Effect.fn("Enrichment.syncFromLog")(function* () {
    const sql = yield* SqlClient.SqlClient;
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
      const plan = yield* entitySyncPlan({
        entity,
        fp,
        locales: settings.locales,
      });
      const added = yield* queueEntityFromPlan({
        entity,
        fp,
        plan,
        nowMs: now,
        debounceMs: options.debounceMs,
      });
      if (added) queued += 1;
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

const updateConceptPrompt = Effect.fn("Enrichment.updateConceptPrompt")(function* (
  conceptId: string,
  decision: ConceptDecision,
) {
  if (decision.action !== "create") return;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE visual_concept
    SET canonical_subject = ${decision.canonicalSubject}, visual_brief = ${decision.visualBrief}, updated_at = now()
    WHERE id = ${conceptId}`;
});

const resolveConceptForEntity = Effect.fn("Enrichment.resolveConceptForEntity")(function* (input: {
  readonly kind: EntityKind;
  readonly entityId: string;
  readonly name: string;
  readonly detach: boolean;
  readonly decision: ConceptDecision;
  readonly current:
    | { readonly concept_id: string; readonly source: string; readonly input_fingerprint: string }
    | undefined;
}) {
  const sql = yield* SqlClient.SqlClient;
  const normalized = normalizeConceptKey(input.name);

  if (
    input.current !== undefined &&
    !input.detach &&
    (input.current.source === "manual" || input.kind === "recipe")
  ) {
    yield* updateConceptPrompt(input.current.concept_id, input.decision);
    return input.current.concept_id;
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
    readonly decision: ConceptDecision;
  }) {
    const sql = yield* SqlClient.SqlClient;
    const random = yield* SecureRandom.SecureRandom;
    const detach = input.job.payload.detach === true;
    const [current] = yield* sql<{
      concept_id: string;
      source: string;
      input_fingerprint: string;
    }>`SELECT concept_id, source, input_fingerprint FROM entity_visual
      WHERE entity_kind = ${input.kind} AND entity_id = ${input.entityId}`;
    const conceptId = yield* resolveConceptForEntity({
      kind: input.kind,
      entityId: input.entityId,
      name: input.name,
      detach,
      decision: input.decision,
      current,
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
    const recipeInputChanged =
      input.kind === "recipe" && current !== undefined && current.input_fingerprint !== input.fp;
    const force = input.job.payload.forceRegenerate === true || detach || recipeInputChanged;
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
        referenceSha256: input.job.payload.referenceSha256,
        forceRegenerate: force,
      },
      priority: input.job.priority,
      notBeforeMs: now,
    });
  },
);

const settleJobFailure = Effect.fn("Enrichment.settleJobFailure")(function* (input: {
  readonly job: ClaimedJob;
  readonly month: string;
  readonly reason: string;
  readonly retryBackoffMs: number;
  readonly conceptId?: string | undefined;
  readonly spent?: readonly ProviderUsage[] | undefined;
}) {
  const random = yield* SecureRandom.SecureRandom;
  if (input.spent !== undefined && input.spent.length > 0) {
    yield* recordUsages({
      month: input.month,
      jobId: input.job.id,
      usages: input.spent,
      nextId: () => random.uuidV4(),
    });
  }
  const terminal = input.reason === "quota" || input.job.attempts >= maxAttempts;
  if (!terminal) {
    const now = yield* Clock.currentTimeMillis;
    const delay = input.retryBackoffMs * 2 ** Math.max(0, input.job.attempts - 1);
    yield* finishJob(input.job.id, "pending", input.reason, now + delay);
    return;
  }
  yield* finishJob(input.job.id, "failed", input.reason);
  if (input.conceptId !== undefined) {
    yield* markPendingVariantsFailed(input.conceptId);
    yield* bumpRevision();
  }
});

const runAnalyzeJob = Effect.fn("Enrichment.runAnalyzeJob")(function* (
  job: ClaimedJob,
  month: string,
  retryBackoffMs: number,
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
  if (spent + conservativeCostMicrousd("analyze") > settings.monthlyCapMicrousd) {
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
    return yield* settleJobFailure({
      job,
      month,
      reason: analyzed.failure.reason,
      retryBackoffMs,
      spent: analyzed.failure.spent,
    });
  }
  const { result, usage } = analyzed.success;
  yield* recordUsages({ month, jobId: job.id, usages: [usage], nextId: () => random.uuidV4() });
  const fp =
    job.payload.inputFingerprint ?? (yield* fingerprint(kind, name, job.payload.ingredients ?? []));
  yield* upsertTranslations({
    entityKind: kind,
    entityId,
    sourceHash: fp,
    sourceText: name,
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
  const written = yield* files.write(sha256, input.bytes).pipe(Effect.result);
  if (written._tag === "Failure") return Option.none<string>();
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
  return Option.some(sha256);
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
  const stored = yield* storeGeneratedVariant({
    conceptId: input.conceptId,
    variant: input.variant,
    ...input.generated,
  });
  if (Option.isNone(stored)) {
    yield* markVariantFailed(input.conceptId, input.variant);
    return "failed" as const;
  }
  return "ok" as const;
});

interface ConceptRecord {
  readonly id: string;
  readonly kind: EntityKind;
  readonly canonicalSubject: string;
  readonly visualBrief: string;
}

interface ProfileJob {
  readonly job: ClaimedJob;
  readonly month: string;
  readonly concept: ConceptRecord;
  readonly force: boolean;
  readonly geminiFallback: boolean;
  readonly retryBackoffMs: number;
}

const drawProfile = Effect.fn("Enrichment.drawProfile")(function* (input: ProfileJob) {
  const providers = yield* EnrichmentProviders;
  const files = yield* PhotoFiles;
  const reference = input.job.payload.referenceSha256;
  const profileBytes =
    reference === undefined
      ? undefined
      : yield* files.read(reference).pipe(
          Effect.mapError(() =>
            EnrichmentProviderError.make({
              reason: "failed",
              detail: "Missing recipe reference",
            }),
          ),
        );
  return yield* providers.generateVariant(
    {
      kind: input.concept.kind,
      variant: "profile",
      profileBytes,
      canonicalSubject: input.concept.canonicalSubject,
      visualBrief: input.concept.visualBrief,
      ingredients: input.job.payload.ingredients,
      instructions: input.job.payload.instructions,
    },
    { geminiFallback: input.geminiFallback },
  );
});

const ensureProfileBytes = Effect.fn("Enrichment.ensureProfileBytes")(function* (
  input: ProfileJob,
) {
  const sql = yield* SqlClient.SqlClient;
  const files = yield* PhotoFiles;
  const random = yield* SecureRandom.SecureRandom;
  const [existing] = yield* sql<{ sha256: string | null; status: string }>`
    SELECT sha256, status FROM asset_variant WHERE concept_id = ${input.concept.id} AND variant = 'profile'`;
  if (!input.force && existing?.status === "ready" && existing.sha256 !== null) {
    const bytesOpt = yield* files.read(existing.sha256).pipe(Effect.option);
    if (Option.isSome(bytesOpt)) return bytesOpt;
  }
  const drawn = yield* drawProfile(input).pipe(Effect.result);
  if (drawn._tag === "Failure") {
    yield* markVariantFailed(input.concept.id, "profile");
    yield* settleJobFailure({
      job: input.job,
      month: input.month,
      reason: drawn.failure.reason,
      retryBackoffMs: input.retryBackoffMs,
      conceptId: input.concept.id,
      spent: drawn.failure.spent,
    });
    return Option.none<Uint8Array>();
  }
  yield* recordUsages({
    month: input.month,
    jobId: input.job.id,
    usages: drawn.success.usages,
    nextId: () => random.uuidV4(),
  });
  const stored = yield* storeGeneratedVariant({
    conceptId: input.concept.id,
    variant: "profile",
    ...drawn.success,
  });
  if (Option.isNone(stored)) {
    yield* markVariantFailed(input.concept.id, "profile");
    yield* settleJobFailure({
      job: input.job,
      month: input.month,
      reason: "storage-write-failed",
      retryBackoffMs: input.retryBackoffMs,
      conceptId: input.concept.id,
    });
    return Option.none<Uint8Array>();
  }
  yield* bumpRevision();
  return Option.some(drawn.success.bytes);
});

const runConceptAssetsJob = Effect.fn("Enrichment.runConceptAssetsJob")(function* (
  job: ClaimedJob,
  month: string,
  retryBackoffMs: number,
) {
  const sql = yield* SqlClient.SqlClient;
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
  const estimate = estimatedConceptCostMicrousd(concept.kind, {
    profileReference: job.payload.referenceSha256 !== undefined,
  });
  if (spent + estimate > settings.monthlyCapMicrousd) {
    return yield* finishJob(job.id, "paused_budget", "monthly-cap-reached");
  }
  const forceProfile = job.payload.forceRegenerate === true && job.attempts === 1;
  const profileOpt = yield* ensureProfileBytes({
    job,
    month,
    concept,
    force: forceProfile,
    geminiFallback: settings.geminiFallback,
    retryBackoffMs,
  });
  if (Option.isNone(profileOpt)) return;

  const outcome = yield* generateConceptDerivatives({
    job,
    month,
    concept,
    forceProfile,
    profileBytes: profileOpt.value,
    geminiFallback: settings.geminiFallback,
  });
  if (outcome !== "ok") {
    yield* settleJobFailure({
      job,
      month,
      reason: outcome === "quota" ? "quota" : "partial-failure",
      retryBackoffMs,
      conceptId,
    });
    return;
  }
  yield* finishJob(job.id, "done");
  yield* bumpRevision();
});

const generateConceptDerivatives = Effect.fn("Enrichment.generateConceptDerivatives")(
  function* (input: {
    readonly job: ClaimedJob;
    readonly month: string;
    readonly concept: ConceptRecord;
    readonly forceProfile: boolean;
    readonly profileBytes: Uint8Array;
    readonly geminiFallback: boolean;
  }) {
    const providers = yield* EnrichmentProviders;
    const alreadyReady = input.forceProfile
      ? new Set<string>()
      : yield* readyDerivatives(input.concept.id);
    const derivatives = Arr.filter(
      eagerVariantsFor(input.concept.kind),
      (variant) => variant !== "profile" && !alreadyReady.has(variant),
    );
    const results = yield* Effect.forEach(
      derivatives,
      (variant) =>
        providers
          .generateVariant(
            {
              kind: input.concept.kind,
              variant,
              canonicalSubject: input.concept.canonicalSubject,
              visualBrief: input.concept.visualBrief,
              ingredients: input.job.payload.ingredients,
              instructions: input.job.payload.instructions,
              profileBytes: input.profileBytes,
            },
            { geminiFallback: input.geminiFallback },
          )
          .pipe(
            Effect.flatMap((generated) =>
              persistDerivative({
                month: input.month,
                jobId: input.job.id,
                conceptId: input.concept.id,
                variant,
                generated,
              }),
            ),
            Effect.catchTag("EnrichmentProviderError", (error) =>
              handleDerivativeFailure({
                month: input.month,
                jobId: input.job.id,
                conceptId: input.concept.id,
                variant,
                error,
              }),
            ),
          ),
      { concurrency: 3 },
    );
    if (Arr.some(results, (r) => r === "quota")) return "quota" as const;
    return Arr.some(results, (r) => r === "failed") ? ("failed" as const) : ("ok" as const);
  },
);

const readyDerivatives = Effect.fn("Enrichment.readyDerivatives")(function* (conceptId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ variant: string }>`
    SELECT variant FROM asset_variant WHERE concept_id = ${conceptId} AND status = 'ready'`;
  return new Set(Arr.map(rows, (r) => r.variant));
});

const handleDerivativeFailure = Effect.fn("Enrichment.handleDerivativeFailure")(function* (input: {
  readonly month: string;
  readonly jobId: string;
  readonly conceptId: string;
  readonly variant: AssetVariantName;
  readonly error: EnrichmentProviderError;
}) {
  const random = yield* SecureRandom.SecureRandom;
  const partialSpent = input.error.spent;
  if (partialSpent !== undefined && partialSpent.length > 0) {
    yield* recordUsages({
      month: input.month,
      jobId: input.jobId,
      usages: partialSpent,
      nextId: () => random.uuidV4(),
    });
  }
  yield* markVariantFailed(input.conceptId, input.variant);
  return input.error.reason === "quota" ? ("quota" as const) : ("failed" as const);
});

const processNext = (
  options: Pick<EnrichmentRuntimeOptions, "retryBackoffMs" | "leaseMs" | "failedRetryCooldownMs">,
) =>
  Effect.fn("Enrichment.processNext")(function* () {
    const providers = yield* EnrichmentProviders;
    if (!providers.configured) return false;
    const { settings } = yield* readSettings();
    if (!settings.enabled) return false;
    const now = yield* Clock.currentTimeMillis;
    const month = monthKey(now);
    const spent = yield* readMonthSpend(month);
    const remaining = Math.max(0, settings.monthlyCapMicrousd - spent);
    yield* resumeBudgetPausedJobs(remaining);
    yield* requeueCooledDownFailedJobs(now, options.failedRetryCooldownMs);
    const claimed = yield* claimNextJob(now, options.leaseMs);
    if (Option.isNone(claimed)) return false;
    const job = claimed.value;
    if (job.kind === "concept_assets") {
      yield* runConceptAssetsJob(job, month, options.retryBackoffMs);
    } else {
      yield* runAnalyzeJob(job, month, options.retryBackoffMs);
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
  const { entities } = yield* projectCurrentEntities();
  const currentNames = new Map(
    Arr.map(entities, (entity) => [entityKey(entity.kind, entity.id), entity.name] as const),
  );
  const current = yield* loadManifest(currentNames);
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
    WHERE sha256 = ${sha256} AND content_type IS NOT NULL LIMIT 1`;
  if (row === undefined) return yield* notFound;
  const bytes = yield* files.read(sha256);
  return { bytes, contentType: row.content_type };
});

const validateReference = Effect.fn("Enrichment.validateReference")(function* (
  request: RegenerateRequest,
) {
  const sha = request.referenceSha256;
  if (sha === undefined) return;
  if (request.entityKind !== "recipe" || request.detach === true || !shaPattern.test(sha))
    return yield* invalid;
  const sql = yield* SqlClient.SqlClient;
  const [current] = yield* sql<{ sha256: string }>`
    SELECT a.sha256 FROM entity_visual e JOIN asset_variant a ON a.concept_id = e.concept_id
    WHERE e.entity_kind = 'recipe' AND e.entity_id = ${request.entityId}
      AND a.variant IN ('hero', 'profile') AND a.sha256 IS NOT NULL
    ORDER BY (a.variant = 'hero') DESC LIMIT 1`;
  if (current?.sha256 !== sha) return yield* invalid;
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
  yield* validateReference(request);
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
      referenceSha256: request.referenceSha256,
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
  options: EnrichmentRuntimeOptions,
) {
  const notifications = yield* Notifications;
  yield* reclaimStaleRunningJobs().pipe(Effect.ignoreCause);
  const syncOnce = syncFromLog(options);
  const stepOnce = processNext(options);
  yield* notifications.listen(enrichmentChannel).pipe(
    Stream.flatMap((raw) => decodeSignal(raw).pipe(Option.toArray, Stream.fromIterable)),
    Stream.runForEach((sig) => PubSub.publish(hub, sig)),
    Effect.ignoreCause,
    Effect.andThen(Effect.sleep("5 seconds")),
    Effect.forever,
    Effect.forkScoped,
  );
  yield* notifications.listen(syncChannel).pipe(
    Stream.runForEach(() => syncOnce().pipe(Effect.ignoreCause)),
    Effect.ignoreCause,
    Effect.andThen(Effect.sleep("5 seconds")),
    Effect.forever,
    Effect.forkScoped,
  );
  yield* Effect.gen(function* () {
    yield* syncOnce().pipe(Effect.ignoreCause);
    const ran = yield* stepOnce().pipe(Effect.catchCause(() => Effect.succeed(false)));
    if (!ran) yield* Effect.sleep("5 seconds");
  }).pipe(Effect.forever, Effect.forkScoped);
});

const makeEnrichment = Effect.fn("makeEnrichment")(function* (options: EnrichmentRuntimeOptions) {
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
  if (options.runBackground) yield* forkBackgroundLoops(hub, options);
  return {
    manifest: bind(readManifestFor),
    blob: bind(readBlobFor),
    regenerate: bind(queueRegenerateFor),
    getSettings: bind(readSettingsFor),
    updateSettings: bind(saveSettingsFor),
    syncFromLog: bind(syncFromLog(options)),
    processNext: bind(processNext(options)),
    signals: Stream.fromPubSub(hub),
  } as const;
});

const liveOptions: EnrichmentRuntimeOptions = {
  debounceMs: defaultDebounceMs,
  retryBackoffMs: defaultRetryBackoffMs,
  leaseMs: defaultLeaseMs,
  failedRetryCooldownMs: defaultFailedRetryCooldownMs,
  runBackground: true,
};

const manualOptions: EnrichmentRuntimeOptions = {
  debounceMs: 0,
  retryBackoffMs: 0,
  leaseMs: defaultLeaseMs,
  failedRetryCooldownMs: defaultFailedRetryCooldownMs,
  runBackground: false,
};

export class Enrichment extends Context.Service<
  Enrichment,
  Effect.Success<ReturnType<typeof makeEnrichment>>
>()("@namko/server/enrichment/service/Enrichment") {
  static readonly layer = Layer.effect(Enrichment, makeEnrichment(liveOptions));
  static readonly manualLayer = Layer.effect(Enrichment, makeEnrichment(manualOptions));
  static readonly customLayer = (overrides: Partial<EnrichmentRuntimeOptions>) =>
    Layer.effect(Enrichment, makeEnrichment({ ...manualOptions, ...overrides }));
}
