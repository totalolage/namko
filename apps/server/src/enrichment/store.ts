import { enrichmentChannel } from "@namko/db";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as SqlClient from "effect/sql/SqlClient";
import type {
  AssetVariantName,
  ConceptAssets,
  EnrichmentManifest,
  EnrichmentSettings,
  EntityBinding,
  EntityKind,
  TranslationMeta,
  VariantAsset,
} from "../../../../packages/core/src/enrichment";
import { eagerVariantsFor, entityKey } from "../../../../packages/core/src/enrichment";
import { conservativeCostMicrousd, estimatedConceptCostMicrousd } from "./prompts";
import type { ProviderUsage } from "./providers";

const LocalesSchema = Schema.Array(Schema.String);
const decodeLocales = Schema.decodeUnknownOption(LocalesSchema);

interface SettingsRow {
  readonly settings: EnrichmentSettings;
  readonly revision: number;
}

const defaultSettings: EnrichmentSettings = {
  enabled: true,
  geminiFallback: true,
  monthlyCapMicrousd: 10_000_000,
  locales: ["cs", "uk"],
};

export const monthKey = (nowMs: number): string => {
  const parts = DateTime.toPartsUtc(DateTime.makeUnsafe(nowMs));
  const month = Str.padStart(2, "0")(String(parts.month));
  return `${parts.year}-${month}`;
};

export const ensureSettings = Effect.fn("EnrichmentStore.ensureSettings")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO household_ai_settings (singleton) VALUES (true) ON CONFLICT (singleton) DO NOTHING`;
  yield* sql`INSERT INTO enrichment_cursor (singleton, last_seq) VALUES (true, 0) ON CONFLICT (singleton) DO NOTHING`;
});

export const readSettings = Effect.fn("EnrichmentStore.readSettings")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* ensureSettings();
  const [row] = yield* sql<{
    enabled: boolean;
    gemini_fallback: boolean;
    monthly_cap_microusd: string | number;
    locales: unknown;
    revision: string | number;
  }>`SELECT enabled, gemini_fallback, monthly_cap_microusd, locales, revision
    FROM household_ai_settings WHERE singleton = true`;
  if (row === undefined) return { settings: defaultSettings, revision: 0 } satisfies SettingsRow;
  const locales = Option.getOrElse(decodeLocales(row.locales), () => defaultSettings.locales);
  return {
    settings: {
      enabled: row.enabled,
      geminiFallback: row.gemini_fallback,
      monthlyCapMicrousd: Number(row.monthly_cap_microusd),
      locales: locales.length > 0 ? locales : defaultSettings.locales,
    },
    revision: Number(row.revision),
  } satisfies SettingsRow;
});

export const readMonthSpend = Effect.fn("EnrichmentStore.readMonthSpend")(function* (
  month: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ spent: string | number }>`
    SELECT coalesce(sum(cost_microusd), 0)::bigint AS spent
    FROM ai_usage_ledger WHERE month = ${month}`;
  return Number(row?.spent ?? 0);
});

export const recordUsages = Effect.fn("EnrichmentStore.recordUsages")(function* (input: {
  readonly month: string;
  readonly jobId: string;
  readonly usages: readonly ProviderUsage[];
  readonly nextId: () => Effect.Effect<string>;
}) {
  const sql = yield* SqlClient.SqlClient;
  for (const usage of input.usages) {
    const id = yield* input.nextId();
    yield* sql`INSERT INTO ai_usage_ledger (id, month, job_id, provider, model, operation, cost_microusd)
      VALUES (${id}, ${input.month}, ${input.jobId}, ${usage.provider}, ${usage.model}, ${usage.operation}, ${usage.costMicrousd})`;
  }
});

const encodeRevisionSignal = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Struct({ revision: Schema.Int })),
);

export const bumpRevision = Effect.fn("EnrichmentStore.bumpRevision")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* ensureSettings();
  const [row] = yield* sql<{ revision: string | number }>`
    UPDATE household_ai_settings
    SET revision = revision + 1, updated_at = now()
    WHERE singleton = true
    RETURNING revision`;
  const revision = Number(row?.revision ?? 0);
  const payload = yield* encodeRevisionSignal({ revision }).pipe(Effect.orDie);
  yield* sql`SELECT pg_notify(${enrichmentChannel}, ${payload})`;
  return revision;
});

export interface JobPayload {
  readonly name?: string | undefined;
  readonly ingredients?: readonly string[] | undefined;
  readonly inputFingerprint?: string | undefined;
  readonly instructions?: string | undefined;
  readonly referenceSha256?: string | undefined;
  readonly detach?: boolean | undefined;
  readonly forceRegenerate?: boolean | undefined;
  readonly missingLocales?: readonly string[] | undefined;
}

const JobPayloadSchema = Schema.Struct({
  name: Schema.optional(Schema.String),
  ingredients: Schema.String.pipe(Schema.Array, Schema.optional),
  inputFingerprint: Schema.optional(Schema.String),
  instructions: Schema.optional(Schema.String),
  referenceSha256: Schema.optional(Schema.String),
  detach: Schema.optional(Schema.Boolean),
  forceRegenerate: Schema.optional(Schema.Boolean),
  missingLocales: Schema.String.pipe(Schema.Array, Schema.optional),
});
const decodeJobPayload = Schema.decodeUnknownOption(JobPayloadSchema);
const encodeJobPayload = Schema.encodeEffect(Schema.fromJsonString(JobPayloadSchema));

export interface ClaimedJob {
  readonly id: string;
  readonly kind: "analyze" | "concept_assets" | "backfill_locale";
  readonly dedupeKey: string;
  readonly entityKind: EntityKind | null;
  readonly entityId: string | null;
  readonly conceptId: string | null;
  readonly payload: JobPayload;
  readonly priority: number;
  readonly attempts: number;
}

const requeueMarker = "__requeue__";

const utcIso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

export const enqueueJob = Effect.fn("EnrichmentStore.enqueueJob")(function* (input: {
  readonly id: string;
  readonly kind: "analyze" | "concept_assets" | "backfill_locale";
  readonly dedupeKey: string;
  readonly entityKind?: EntityKind | undefined;
  readonly entityId?: string | undefined;
  readonly conceptId?: string | undefined;
  readonly payload: JobPayload;
  readonly priority: number;
  readonly notBeforeMs: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const nowIso = utcIso(now);
  const body = yield* encodeJobPayload(input.payload).pipe(Effect.orDie);
  const notBeforeIso = utcIso(input.notBeforeMs);
  // Coalesce active jobs with the same dedupe_key; if currently running, mark for immediate requeue.
  yield* sql`INSERT INTO enrichment_job
      (id, kind, dedupe_key, entity_kind, entity_id, concept_id, payload, priority, status, not_before, created_at, updated_at)
    VALUES (
      ${input.id},
      ${input.kind},
      ${input.dedupeKey},
      ${input.entityKind ?? null},
      ${input.entityId ?? null},
      ${input.conceptId ?? null},
      ${body}::jsonb,
      ${input.priority},
      'pending',
      ${notBeforeIso}::timestamp,
      ${nowIso}::timestamp,
      ${nowIso}::timestamp
    )
    ON CONFLICT (dedupe_key) WHERE status in ('pending', 'running', 'paused_budget')
    DO UPDATE SET
      payload = EXCLUDED.payload,
      priority = GREATEST(enrichment_job.priority, EXCLUDED.priority),
      not_before = CASE
        WHEN enrichment_job.status = 'running' THEN enrichment_job.not_before
        ELSE EXCLUDED.not_before
      END,
      last_error = CASE
        WHEN enrichment_job.status = 'running' THEN ${requeueMarker}
        WHEN enrichment_job.status = 'paused_budget' THEN NULL
        ELSE enrichment_job.last_error
      END,
      status = CASE
        WHEN enrichment_job.status = 'paused_budget' THEN 'pending'
        ELSE enrichment_job.status
      END,
      updated_at = ${nowIso}::timestamp`;
});

const parseJobKind = (value: string): ClaimedJob["kind"] =>
  value === "concept_assets" || value === "backfill_locale" ? value : "analyze";

const parseEntityKind = (value: string | null): EntityKind | null =>
  value === "ingredient" || value === "recipe" ? value : null;

export const reclaimStaleRunningJobs = Effect.fn("EnrichmentStore.reclaimStaleRunningJobs")(
  function* (staleBeforeMs?: number) {
    const sql = yield* SqlClient.SqlClient;
    const now = yield* Clock.currentTimeMillis;
    const nowIso = utcIso(now);
    if (staleBeforeMs === undefined) {
      yield* sql`UPDATE enrichment_job
        SET status = 'pending', last_error = NULL, not_before = ${nowIso}::timestamp, updated_at = ${nowIso}::timestamp
        WHERE status = 'running'`;
      return;
    }
    const cutoffIso = utcIso(staleBeforeMs);
    yield* sql`UPDATE enrichment_job
      SET status = 'pending', last_error = NULL, not_before = ${nowIso}::timestamp, updated_at = ${nowIso}::timestamp
      WHERE status = 'running' AND updated_at <= ${cutoffIso}::timestamp`;
  },
);

const maxFailedRetryCooldownMs = 6 * 60 * 60 * 1000;

/** Whether the newest job for this key already covers the same input, including one waiting to retry. */
export const hasCurrentJob = Effect.fn("EnrichmentStore.hasCurrentJob")(function* (
  dedupeKey: string,
  inputFingerprint: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [latest] = yield* sql<{ current: boolean }>`
    SELECT status <> 'done'
      AND coalesce(payload->>'inputFingerprint', '') = ${inputFingerprint}
      AND NOT (status = 'failed' AND coalesce(last_error, '') IN ('missing-entity', 'missing-concept', 'unconfigured')) AS current
    FROM enrichment_job
    WHERE dedupe_key = ${dedupeKey}
    ORDER BY updated_at DESC, created_at DESC
    LIMIT 1`;
  return latest?.current === true;
});

/**
 * Failed jobs retry after the cooldown, which doubles each round up to 6 hours. The payload counts
 * rounds, so a new input starts fresh. Retries keep the variants a forced redraw already finished.
 */
export const requeueCooledDownFailedJobs = Effect.fn("EnrichmentStore.requeueCooledDownFailedJobs")(
  function* (nowMs: number, cooldownMs: number) {
    const sql = yield* SqlClient.SqlClient;
    const nowIso = utcIso(nowMs);
    yield* sql`UPDATE enrichment_job AS j
      SET status = 'pending',
          attempts = 0,
          last_error = NULL,
          payload = CASE WHEN j.kind = 'concept_assets' THEN j.payload - 'forceRegenerate' ELSE j.payload END
            || jsonb_build_object('failedRounds', coalesce((j.payload->>'failedRounds')::int, 0) + 1),
          not_before = ${nowIso}::timestamp,
          updated_at = ${nowIso}::timestamp
      WHERE j.status = 'failed'
        AND j.updated_at + interval '1 millisecond' * LEAST(
          ${cooldownMs}::float8 * power(2, LEAST(coalesce((j.payload->>'failedRounds')::int, 0), 16)),
          ${maxFailedRetryCooldownMs}::float8
        ) <= ${nowIso}::timestamp
        AND coalesce(j.last_error, '') NOT IN ('missing-entity', 'missing-concept', 'unconfigured')
        AND NOT EXISTS (
          SELECT 1 FROM enrichment_job AS active
          WHERE active.dedupe_key = j.dedupe_key
            AND active.status IN ('pending', 'running', 'paused_budget')
        )
        AND j.id = (
          SELECT latest.id FROM enrichment_job AS latest
          WHERE latest.dedupe_key = j.dedupe_key
          ORDER BY latest.updated_at DESC, latest.created_at DESC
          LIMIT 1
        )`;
  },
);

export const claimNextJob = Effect.fn("EnrichmentStore.claimNextJob")(function* (
  nowMs: number,
  leaseMs: number,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* reclaimStaleRunningJobs(nowMs - leaseMs);
  const nowIso = utcIso(nowMs);
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const [candidate] = yield* sql<{
        id: string;
        kind: string;
        dedupe_key: string;
        entity_kind: string | null;
        entity_id: string | null;
        concept_id: string | null;
        payload: unknown;
        priority: number;
        attempts: number;
      }>`SELECT id, kind, dedupe_key, entity_kind, entity_id, concept_id, payload, priority, attempts
        FROM enrichment_job
        WHERE status = 'pending' AND not_before <= ${nowIso}::timestamp
        ORDER BY priority DESC, created_at ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED`;
      if (candidate === undefined) return Option.none<ClaimedJob>();
      yield* sql`UPDATE enrichment_job
        SET status = 'running', last_error = NULL, attempts = attempts + 1, updated_at = ${nowIso}::timestamp
        WHERE id = ${candidate.id}`;
      return Option.some<ClaimedJob>({
        id: candidate.id,
        kind: parseJobKind(candidate.kind),
        dedupeKey: candidate.dedupe_key,
        entityKind: parseEntityKind(candidate.entity_kind),
        entityId: candidate.entity_id,
        conceptId: candidate.concept_id,
        payload: Option.getOrElse(decodeJobPayload(candidate.payload), () => ({})),
        priority: candidate.priority,
        attempts: candidate.attempts + 1,
      });
    }),
  );
});

export const finishJob = Effect.fn("EnrichmentStore.finishJob")(function* (
  id: string,
  status: "done" | "failed" | "paused_budget" | "pending",
  lastError?: string,
  nextNotBeforeMs?: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const nowIso = utcIso(now);
  if (status === "done") {
    yield* sql`UPDATE enrichment_job
      SET
        status = CASE WHEN last_error = ${requeueMarker} THEN 'pending' ELSE 'done' END,
        attempts = CASE WHEN last_error = ${requeueMarker} THEN 0 ELSE attempts END,
        not_before = CASE WHEN last_error = ${requeueMarker} THEN ${nowIso}::timestamp ELSE not_before END,
        last_error = NULL,
        updated_at = ${nowIso}::timestamp
      WHERE id = ${id}`;
    return;
  }
  if (nextNotBeforeMs !== undefined) {
    const nextIso = utcIso(nextNotBeforeMs);
    yield* sql`UPDATE enrichment_job
      SET status = ${status}, last_error = ${lastError ?? null}, not_before = ${nextIso}::timestamp, updated_at = ${nowIso}::timestamp
      WHERE id = ${id}`;
    return;
  }
  yield* sql`UPDATE enrichment_job
    SET status = ${status}, last_error = ${lastError ?? null}, updated_at = ${nowIso}::timestamp
    WHERE id = ${id}`;
});

export const resumeBudgetPausedJobs = Effect.fn("EnrichmentStore.resumeBudgetPausedJobs")(
  function* (remainingMicrousd?: number) {
    const sql = yield* SqlClient.SqlClient;
    const now = yield* Clock.currentTimeMillis;
    const nowIso = utcIso(now);
    if (remainingMicrousd === undefined) {
      yield* sql`UPDATE enrichment_job
        SET status = 'pending', last_error = NULL, not_before = ${nowIso}::timestamp, updated_at = ${nowIso}::timestamp
        WHERE status = 'paused_budget'`;
      return;
    }
    const analyzeCost = conservativeCostMicrousd("analyze");
    const ingredientCost = estimatedConceptCostMicrousd("ingredient");
    const recipeCost = estimatedConceptCostMicrousd("recipe");
    if (remainingMicrousd >= analyzeCost) {
      yield* sql`UPDATE enrichment_job
        SET status = 'pending', last_error = NULL, not_before = ${nowIso}::timestamp, updated_at = ${nowIso}::timestamp
        WHERE status = 'paused_budget' AND kind in ('analyze', 'backfill_locale')`;
    }
    if (remainingMicrousd >= ingredientCost) {
      yield* sql`UPDATE enrichment_job
        SET status = 'pending', last_error = NULL, not_before = ${nowIso}::timestamp, updated_at = ${nowIso}::timestamp
        WHERE status = 'paused_budget' AND kind = 'concept_assets' AND entity_kind = 'ingredient'`;
    }
    if (remainingMicrousd >= recipeCost) {
      const adjustmentCost = estimatedConceptCostMicrousd("recipe", { profileReference: true });
      yield* sql`UPDATE enrichment_job
        SET status = 'pending', last_error = NULL, not_before = ${nowIso}::timestamp, updated_at = ${nowIso}::timestamp
        WHERE status = 'paused_budget' AND kind = 'concept_assets' AND entity_kind = 'recipe'
          AND (payload->>'referenceSha256' IS NULL OR ${remainingMicrousd >= adjustmentCost})`;
    }
  },
);

export const upsertTranslations = Effect.fn("EnrichmentStore.upsertTranslations")(
  function* (input: {
    readonly entityKind: EntityKind;
    readonly entityId: string;
    readonly sourceHash: string;
    readonly sourceText: string;
    readonly detectedLocale: string;
    readonly translations: Readonly<Record<string, string>>;
  }) {
    const sql = yield* SqlClient.SqlClient;
    const cleanSourceText = Str.trim(input.sourceText);
    for (const [locale, text] of Rec.toEntries(input.translations)) {
      const cleanLocale = Str.trim(locale);
      const cleanText = Str.trim(text);
      if (cleanLocale === "" || cleanText === "") continue;
      const source = cleanLocale === input.detectedLocale ? "input" : "auto";
      yield* sql`INSERT INTO entity_translation (entity_kind, entity_id, locale, source_hash, source_text, text, source)
      VALUES (${input.entityKind}, ${input.entityId}, ${cleanLocale}, ${input.sourceHash}, ${cleanSourceText}, ${cleanText}, ${source})
      ON CONFLICT (entity_kind, entity_id, locale)
      DO UPDATE SET
        source_hash = EXCLUDED.source_hash,
        source_text = EXCLUDED.source_text,
        text = EXCLUDED.text,
        source = EXCLUDED.source,
        updated_at = now()`;
    }
  },
);

export const upsertPendingVariants = Effect.fn("EnrichmentStore.upsertPendingVariants")(function* (
  conceptId: string,
  variants: readonly AssetVariantName[],
  forceReset: boolean,
) {
  const sql = yield* SqlClient.SqlClient;
  for (const variant of variants) {
    if (forceReset) {
      yield* sql`INSERT INTO asset_variant (concept_id, variant, status)
        VALUES (${conceptId}, ${variant}, 'pending')
        ON CONFLICT (concept_id, variant)
        DO UPDATE SET status = 'pending', updated_at = now()`;
    } else {
      yield* sql`INSERT INTO asset_variant (concept_id, variant, status)
        VALUES (${conceptId}, ${variant}, 'pending')
        ON CONFLICT (concept_id, variant) DO NOTHING`;
    }
  }
});

export const saveReadyVariant = Effect.fn("EnrichmentStore.saveReadyVariant")(function* (input: {
  readonly conceptId: string;
  readonly variant: AssetVariantName;
  readonly sha256: string;
  readonly contentType: string;
  readonly width: number;
  readonly height: number;
  readonly size: number;
  readonly provider: string;
  readonly promptVersion: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO asset_variant
      (concept_id, variant, sha256, content_type, width, height, size, status, provider, prompt_version)
    VALUES (
      ${input.conceptId}, ${input.variant}, ${input.sha256}, ${input.contentType},
      ${input.width}, ${input.height}, ${input.size}, 'ready', ${input.provider}, ${input.promptVersion}
    )
    ON CONFLICT (concept_id, variant)
    DO UPDATE SET
      sha256 = EXCLUDED.sha256,
      content_type = EXCLUDED.content_type,
      width = EXCLUDED.width,
      height = EXCLUDED.height,
      size = EXCLUDED.size,
      status = 'ready',
      provider = EXCLUDED.provider,
      prompt_version = EXCLUDED.prompt_version,
      updated_at = now()`;
});

export const markVariantFailed = Effect.fn("EnrichmentStore.markVariantFailed")(function* (
  conceptId: string,
  variant: AssetVariantName,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE asset_variant SET status = 'failed', updated_at = now()
    WHERE concept_id = ${conceptId} AND variant = ${variant}`;
});

export const markPendingVariantsFailed = Effect.fn("EnrichmentStore.markPendingVariantsFailed")(
  function* (conceptId: string) {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE asset_variant SET status = 'failed', updated_at = now()
      WHERE concept_id = ${conceptId} AND status = 'pending'`;
  },
);

export const loadManifest = Effect.fn("EnrichmentStore.loadManifest")(function* (
  currentNames?: ReadonlyMap<string, string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const { settings, revision } = yield* readSettings();
  const conceptRows = yield* sql<{ id: string; kind: string; slug: string }>`
    SELECT id, kind, slug FROM visual_concept
    WHERE id IN (SELECT concept_id FROM entity_visual)`;
  const variantRows = yield* sql<VariantRow>`
    SELECT concept_id, variant, sha256, content_type, width, height, status FROM asset_variant`;
  const bindingRows = yield* sql<BindingRow>`
    SELECT entity_kind, entity_id, concept_id, source FROM entity_visual`;
  const translationRows = yield* sql<TranslationRow>`
    SELECT entity_kind, entity_id, locale, source_text, text, source FROM entity_translation`;

  const { variantsByConcept, statusesByConcept } = collectVariants(variantRows);
  const { translations, translationMeta } = buildTranslations(translationRows, currentNames);
  return {
    revision,
    locales: settings.locales,
    entities: buildEntities(bindingRows, statusesByConcept),
    concepts: buildConcepts(conceptRows, variantsByConcept),
    translations,
    translationMeta,
  } satisfies EnrichmentManifest;
});

interface VariantRow {
  readonly concept_id: string;
  readonly variant: string;
  readonly sha256: string | null;
  readonly content_type: string | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly status: string;
}

interface BindingRow {
  readonly entity_kind: string;
  readonly entity_id: string;
  readonly concept_id: string;
  readonly source: string;
}

interface TranslationRow {
  readonly entity_kind: string;
  readonly entity_id: string;
  readonly locale: string;
  readonly source_text: string;
  readonly text: string;
  readonly source: string;
}

function parseVariantName(value: string): AssetVariantName | undefined {
  return value === "profile" || value === "hero" || value === "icon" || value === "texture"
    ? value
    : undefined;
}

// A redraw changes the job status but retains the last published bytes until replacement.
function publishedAsset(row: VariantRow): VariantAsset | undefined {
  if (row.sha256 === null || row.content_type === null) return undefined;
  if (row.width === null || row.height === null) return undefined;
  return {
    sha256: row.sha256,
    contentType: row.content_type,
    width: row.width,
    height: row.height,
  };
}

// Old pending textures must not hold up a complete pack. Ready textures remain readable.
const generatedVariants = new Set([
  ...eagerVariantsFor("ingredient"),
  ...eagerVariantsFor("recipe"),
]);

function collectVariants(rows: readonly VariantRow[]) {
  const variantsByConcept = new Map<string, Partial<Record<AssetVariantName, VariantAsset>>>();
  const statusesByConcept = new Map<string, string[]>();
  for (const row of rows) {
    const name = parseVariantName(row.variant);
    if (name === undefined) continue;
    if (generatedVariants.has(name)) {
      const list = statusesByConcept.get(row.concept_id) ?? [];
      list.push(row.status);
      statusesByConcept.set(row.concept_id, list);
    }
    const asset = publishedAsset(row);
    if (asset === undefined) continue;
    const bag = variantsByConcept.get(row.concept_id) ?? {};
    bag[name] = asset;
    variantsByConcept.set(row.concept_id, bag);
  }
  return { variantsByConcept, statusesByConcept };
}

function buildConcepts(
  rows: readonly { readonly id: string; readonly kind: string; readonly slug: string }[],
  variantsByConcept: ReadonlyMap<string, Partial<Record<AssetVariantName, VariantAsset>>>,
): Record<string, ConceptAssets> {
  const concepts: Record<string, ConceptAssets> = {};
  for (const row of rows) {
    const kind = parseEntityKind(row.kind);
    if (kind === null) continue;
    concepts[row.id] = {
      id: row.id,
      kind,
      slug: row.slug,
      variants: variantsByConcept.get(row.id) ?? {},
    };
  }
  return concepts;
}

function deriveConceptStatus(statuses: readonly string[]): "pending" | "ready" | "failed" {
  if (statuses.length === 0 || Arr.some(statuses, (s) => s === "pending")) return "pending";
  if (Arr.some(statuses, (s) => s === "ready")) return "ready";
  return "failed";
}

function buildEntities(
  rows: readonly BindingRow[],
  statusesByConcept: ReadonlyMap<string, readonly string[]>,
): Record<string, EntityBinding> {
  const shareCounts = new Map<string, number>();
  for (const row of rows) {
    shareCounts.set(row.concept_id, (shareCounts.get(row.concept_id) ?? 0) + 1);
  }
  const entities: Record<string, EntityBinding> = {};
  for (const row of rows) {
    const kind = parseEntityKind(row.entity_kind);
    if (kind === null) continue;
    entities[entityKey(kind, row.entity_id)] = {
      conceptId: row.concept_id,
      source: row.source === "manual" ? "manual" : "auto",
      status: deriveConceptStatus(statusesByConcept.get(row.concept_id) ?? []),
      sharedCount: shareCounts.get(row.concept_id) ?? 1,
    };
  }
  return entities;
}

function buildTranslations(
  rows: readonly TranslationRow[],
  currentNames?: ReadonlyMap<string, string>,
): {
  readonly translations: Record<string, Record<string, string>>;
  readonly translationMeta: Record<string, TranslationMeta>;
} {
  const translations: Record<string, Record<string, string>> = {};
  const translationMeta: Record<string, TranslationMeta> = {};
  for (const row of rows) {
    const kind = parseEntityKind(row.entity_kind);
    if (kind === null) continue;
    const key = entityKey(kind, row.entity_id);
    const current = currentNames?.get(key);
    if (
      current !== undefined &&
      row.source_text !== "" &&
      Str.trim(row.source_text) !== Str.trim(current)
    ) {
      continue;
    }
    const bag = translations[key] ?? {};
    bag[row.locale] = row.text;
    translations[key] = bag;
    const prevMeta = translationMeta[key];
    const sourceLocale = row.source === "input" ? row.locale : (prevMeta?.sourceLocale ?? "");
    const sourceText = row.source_text !== "" ? row.source_text : (prevMeta?.sourceText ?? "");
    translationMeta[key] = { sourceText, sourceLocale };
  }
  return { translations, translationMeta };
}
