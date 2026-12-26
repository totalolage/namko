import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import * as Str from "effect/String";
import * as Struct from "effect/Struct";
import * as Tuple from "effect/Tuple";
import type { SignOutConsent } from "../../../packages/core/src/client-store";
import type {
  EnrichmentManifest,
  EnrichmentSettingsResponse,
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
  deferred: Schema.Int,
  deferredClosure: Schema.Boolean,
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

export const Decision = Schema.Literals(["approve", "decline"]);
export type Decision = typeof Decision.Type;

export interface EnrichmentSettingsPatch {
  readonly enabled?: boolean | undefined;
  readonly geminiFallback?: boolean | undefined;
  readonly monthlyCapMicrousd?: number | undefined;
  readonly locales?: readonly string[] | undefined;
}

export interface RecipeImageRegenerateInput {
  readonly recipe: string;
  readonly instructions?: string | undefined;
  readonly referenceSha256?: string | undefined;
}

export interface EnrichmentSnapshot {
  readonly manifest: EnrichmentManifest;
  readonly blobs: Readonly<Record<string, string>>;
}

export type SignOutOutcome =
  | (SignOutConsent & { readonly kind: "changed" })
  | { readonly kind: "busy" }
  | { readonly kind: "signed-out" };

/** The single boundary between the web UI and the sync engine and household API. */
export class Household extends Context.Service<
  Household,
  {
    readonly states: Stream.Stream<ClientState>;
    readonly enrichments: Stream.Stream<EnrichmentSnapshot>;
    send: (intent: Intent) => Effect.Effect<void, HouseholdError>;
    readonly sync: Effect.Effect<void>;
    readonly enrichmentSettings: Effect.Effect<EnrichmentSettingsResponse, HouseholdError>;
    updateEnrichmentSettings: (
      patch: EnrichmentSettingsPatch,
    ) => Effect.Effect<EnrichmentSettingsResponse, HouseholdError>;
    regenerateRecipeImage: (
      input: RecipeImageRegenerateInput,
    ) => Effect.Effect<{ readonly queued: boolean }, HouseholdError>;
    readonly signIn: Effect.Effect<void, HouseholdError>;
    readonly signOutSnapshot: Effect.Effect<SignOutConsent, HouseholdError>;
    signOut: (consent: SignOutConsent) => Effect.Effect<SignOutOutcome, HouseholdError>;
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
