import * as Schema from "effect/Schema";

const text = Schema.NonEmptyString.check(Schema.isMaxLength(256));
const number = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1e9 }));
const amount = Schema.NullOr(number);
const quantity = { item: text, unit: Schema.String, amount };
const ingredient = { ...quantity, name: text };
const itemPhoto = Schema.optional(Schema.String.check(Schema.isPattern(/^[\w-]{1,128}$/)));
const pictured = { ...ingredient, itemPhoto };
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
export const Operation = Schema.Union([
  event("add", pictured),
  event("set", { ...quantity, itemPhoto, photoOnly: Schema.optional(Schema.Literal(true)) }),
  event("remove", { item: text, unit: Schema.String }),
  event("move", { item: text, index: Schema.Int }),
  event("buy", { ...quantity, purchase: text, label: Schema.optional(text) }),
  event("undo", { purchase: text }),
  event("join", {}),
  event("finish", { everyone: Schema.Boolean }),
  event("resolve", { conflict: Schema.NonEmptyString, choice: text }),
  event("merge", { item: text, into: text }),
  event("skip", { item: text, forever: Schema.Boolean }),
  event("recipe", {
    recipe: text,
    base: Schema.String,
    name: Schema.optional(text),
    photo: Schema.optional(Schema.String),
    ingredients: Schema.Struct(pictured).pipe(Schema.Array, Schema.optional),
  }),
  event("plan", { recipe: text, batch: text, multiplier: number }),
  event("check", { ...ingredient, share: amount, expected: amount }),
  event("cook", { batch: text }),
  event("dismiss", { batch: text, item: text }),
]);
export type Operation = typeof Operation.Type;
type Payload<T> = T extends Operation ? Omit<T, keyof typeof meta> : never;
export type Intent = Payload<Operation>;
