import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import * as Str from "effect/String";
import * as Struct from "effect/Struct";
import * as Tuple from "effect/Tuple";
import type {
  EnrichmentManifest,
  EnrichmentSettingsResponse,
  EntityKind,
} from "../../../packages/core/src/enrichment";
import { NewOperation, Operation } from "../../../packages/core/src/operations";

type Meta = "v" | "id" | "membership" | "trip" | "at";
interface WithoutMeta extends Struct.Lambda {
  <F extends Schema.Struct.Fields>(struct: Schema.Struct<F>): Schema.Struct<Omit<F, Meta>>;
  readonly "~lambda.out": this["~lambda.in"] extends Schema.Struct<Schema.Struct.Fields>
    ? Schema.Struct<Omit<this["~lambda.in"]["fields"], Meta>>
    : never;
}
const withoutMeta = Struct.lambda<WithoutMeta>((struct) =>
  struct.mapFields(Struct.omit(["v", "id", "membership", "trip", "at"])),
);

/** What the UI may ask the sync engine to record. The engine stamps the rest. */
export const Intent = NewOperation.mapMembers(Tuple.map(withoutMeta));
export type Intent = typeof Intent.Type;

export const ClientState = Schema.Struct({
  status: Schema.Literals([
    "loading",
    "login",
    "waiting",
    "declined",
    "removed",
    "ready",
    "error",
    "incompatible",
  ]),
  membership: Schema.String,
  operations: Schema.Array(Operation),
  offline: Schema.Boolean,
  pending: Schema.Int,
});
export type ClientState = typeof ClientState.Type;

export const Member = Schema.Struct({
  membership: Schema.String,
  email: Schema.String,
  name: Schema.String,
  parent: Schema.NullOr(Schema.String),
  root: Schema.Boolean,
  removable: Schema.Boolean,
});
export type Member = typeof Member.Type;

export const Members = Schema.Struct({
  me: Schema.String,
  members: Schema.Array(Member),
  requests: Schema.Array(
    Schema.Struct({ id: Schema.String, email: Schema.String, name: Schema.String }),
  ),
  invitations: Schema.Array(Schema.Struct({ email: Schema.String, inviter: Schema.String })),
});
export type Members = typeof Members.Type;

/** Why an online-only household action did not happen. */
export const Refusal = Schema.Literals([
  "offline",
  "invalid",
  "duplicate",
  "decided",
  "forbidden",
  "stale",
  "rejected",
]);
export type Refusal = typeof Refusal.Type;

export class HouseholdError extends Schema.TaggedError<
  HouseholdError,
  { readonly brand: unique symbol }
>()("HouseholdError", {
  reason: Refusal,
  detail: Schema.String,
}) {}

/** Why the server did not generate a dish photo (docs/api.md, `POST /api/photos/generate`). */
export const GenerationRefusal = Schema.Literals([
  "offline",
  "stale",
  "invalid",
  "unconfigured",
  "quota",
  "busy",
  "failed",
]);
export type GenerationRefusal = typeof GenerationRefusal.Type;

export class GenerationError extends Schema.TaggedError<
  GenerationError,
  { readonly brand: unique symbol }
>()("GenerationError", {
  reason: GenerationRefusal,
  detail: Schema.String,
}) {}

/**
 * What a photo generation sends to the server and, through it, to OpenAI and, when OpenAI
 * cannot draw it, to Google Gemini. Nothing else. A
 * household item is sent as its name alone, marked as an ingredient, with no ingredients.
 */
export const Dish = Schema.Struct({
  name: Schema.String,
  ingredients: Schema.Array(Schema.String),
  subject: Schema.optionalKey(Schema.Literal("ingredient")),
});
export type Dish = typeof Dish.Type;

export const Decision = Schema.Literals(["approve", "decline"]);
export type Decision = typeof Decision.Type;

export interface EnrichmentSettingsPatch {
  readonly enabled?: boolean | undefined;
  readonly geminiFallback?: boolean | undefined;
  readonly monthlyCapMicrousd?: number | undefined;
  readonly locales?: readonly string[] | undefined;
}

export interface RegenerateTarget {
  readonly entityKind: EntityKind;
  readonly entityId: string;
  readonly instructions?: string | undefined;
  readonly detach?: boolean | undefined;
}

export interface EnrichmentSnapshot {
  readonly manifest: EnrichmentManifest;
  readonly blobs: Readonly<Record<string, string>>;
}

/** The single boundary between the web UI and the sync engine and household API. */
export class Household extends Context.Service<
  Household,
  {
    readonly states: Stream.Stream<ClientState>;
    readonly enrichments: Stream.Stream<EnrichmentSnapshot>;
    send: (intent: Intent) => Effect.Effect<void, HouseholdError>;
    readonly sync: Effect.Effect<void>;
    photo: (file: File) => Effect.Effect<string, HouseholdError>;
    /** Online only, as the active membership. Resolves to the generated JPEG bytes. */
    generatePhoto: (dish: Dish) => Effect.Effect<Uint8Array<ArrayBuffer>, GenerationError>;
    readonly enrichmentSettings: Effect.Effect<EnrichmentSettingsResponse, HouseholdError>;
    updateEnrichmentSettings: (
      patch: EnrichmentSettingsPatch,
    ) => Effect.Effect<EnrichmentSettingsResponse, HouseholdError>;
    regenerateEnrichment: (target: RegenerateTarget) => Effect.Effect<void, HouseholdError>;
    readonly signIn: Effect.Effect<void, HouseholdError>;
    readonly signOut: Effect.Effect<void, HouseholdError>;
    /** Household management is online-only and acts as the active membership. */
    readonly members: Effect.Effect<Members, HouseholdError>;
    invite: (email: string) => Effect.Effect<void, HouseholdError>;
    decide: (request: {
      readonly id: string;
      readonly decision: Decision;
    }) => Effect.Effect<void, HouseholdError>;
    remove: (target: string) => Effect.Effect<void, HouseholdError>;
  }
>()("@namko/web/household") {}

const word = Random.nextIntBetween(0, 0xffff_ffff);
const hex = (value: number, width: number) =>
  Str.slice(-width)(Str.padStart(width, "0")(value.toString(16)));

/** A random version 4 UUID for a fresh item, purchase, batch or recipe identity. */
export const fresh = Effect.map(
  Effect.all([word, word, word, word], { concurrency: 1 }),
  ([a, b, c, d]) =>
    `${hex(a, 8)}-${hex(b >>> 16, 4)}-${hex((b & 0x0fff) | 0x4000, 4)}-${hex(((c >>> 16) & 0x3fff) | 0x8000, 4)}-${hex(c & 0xffff, 4)}${hex(d, 8)}`,
);
