import * as Schema from "effect/Schema";
import * as Str from "effect/String";

const text = Schema.NonEmptyString.check(Schema.isMaxLength(256));
const number = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1e9 }));
const positive = number.check(Schema.isGreaterThan(0));
const amount = Schema.NullOr(number);
const quantity = { item: text, unit: Schema.String, amount };
const ingredient = { ...quantity, name: text };
const itemPhoto = Schema.optional(Schema.String.check(Schema.isPattern(/^[\w-]{1,128}$/)));
const pictured = { ...ingredient, itemPhoto };
const recipeLine = Schema.Struct({
  ...pictured,
  toTaste: Schema.optional(Schema.Boolean),
}).check(
  Schema.makeFilter((line) => line.toTaste !== true || (line.amount === null && line.unit === "")),
);
const meta = {
  v: Schema.Literal(1),
  id: text,
  membership: text,
  trip: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  at: Schema.Int,
  seen: text.pipe(Schema.Array, Schema.optional),
};
function event<K extends string, F extends Schema.Struct.Fields>(kind: K, fields: F) {
  return Schema.Struct({ ...meta, kind: Schema.Literal(kind), ...fields });
}
const sharedOperations = [
  event("add", pictured),
  event("set", {
    ...quantity,
    name: Schema.optional(text),
    itemPhoto,
    photoOnly: Schema.optional(Schema.Literal(true)),
  }),
  event("remove", { item: text, unit: Schema.String }),
  event("move", { item: text, unit: Schema.optional(Schema.String), index: Schema.Int }),
  event("undo", { purchase: text }),
  event("resolve", { conflict: Schema.NonEmptyString, choice: text }),
  event("merge", { item: text, into: text }),
  event("skip", { item: text, forever: Schema.Boolean }),
  event("unit", { unit: text }),
  event("link", {
    from: text,
    to: text,
    fromAmount: positive,
    toAmount: positive,
    forItem: Schema.optional(text),
  }),
  event("recipe", {
    recipe: text,
    base: Schema.String,
    name: Schema.optional(text),
    photo: Schema.optional(Schema.String),
    ingredients: recipeLine.pipe(Schema.Array, Schema.optional),
  }),
  event("settings", {
    activeIdleMinutes: positive,
    doneIdleMinutes: positive,
    routeGapMinutes: positive,
  }),
] as const;

/** Retired operation kinds kept decodable so historical journals replay cleanly. */
const legacyOperations = [
  event("join", {}),
  event("finish", { everyone: Schema.Boolean }),
  event("plan", { recipe: text, batch: text, multiplier: number }),
  event("check", { ...ingredient, share: amount, expected: amount }),
  event("cook", { batch: text }),
  event("dismiss", { batch: text, item: text }),
] as const;
/** Contents describe a single container and never establish a conversion. */
export const packUnit = "balení";
const cupSpelling = /^kel[ií]m(?:ek|ky|k[uů])$/iu;
export const isCupUnit = (unit: string) => cupSpelling.test(Str.trim(unit));
export const isPackUnit = (unit: string) => unit === packUnit || isCupUnit(unit);

/** A generic pack may hold cups. A cup cannot hold other cups. */
export const permitsContents = (container: string) => (unit: string) =>
  Str.trim(unit) !== packUnit && !(isCupUnit(container) && isCupUnit(unit));

const contentUnit = text.check(Schema.makeFilter((unit) => Str.trim(unit) !== ""));
const pack = Schema.optional(Schema.Struct({ amount: positive, unit: contentUnit }));
const packedInPacks = Schema.makeFilter(
  (buy: {
    readonly amount: number | null;
    readonly unit: string;
    readonly pack?: { readonly unit: string } | undefined;
  }) =>
    buy.pack === undefined ||
    (isPackUnit(buy.unit) &&
      permitsContents(buy.unit)(buy.pack.unit) &&
      buy.amount !== null &&
      buy.amount > 0 &&
      Number.isInteger(buy.amount)),
);

/** Journal schema for historical and synced operations, including legacy buys and retired kinds. */
export const Operation = Schema.Union([
  ...sharedOperations,
  ...legacyOperations,
  event("buy", { ...quantity, purchase: text, label: Schema.optional(text), pack }).check(
    packedInPacks,
  ),
]);

/** Write schema for newly recorded operations. Retired kinds are read-only and purchases require a positive amount. */
export const NewOperation = Schema.Union([
  ...sharedOperations,
  event("buy", {
    item: text,
    unit: Schema.String,
    amount: positive,
    purchase: text,
    label: Schema.optional(text),
    pack,
  }).check(packedInPacks),
]);

export type Operation = typeof Operation.Type;
export type NewOperation = typeof NewOperation.Type;
type Payload<T> = T extends NewOperation ? Omit<T, keyof typeof meta> : never;
export type Intent = Payload<NewOperation>;
