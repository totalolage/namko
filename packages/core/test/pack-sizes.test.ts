import { expect, test } from "bun:test";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { projectAt } from "../src/list";
import { type Intent, NewOperation, Operation, packUnit } from "../src/operations";
import { knownPackSizes } from "../src/pack-sizes";

function event(at: number, intent: Intent, trip = 0, membership = "m"): Operation {
  return { v: 1, id: String(at), membership, trip, at, ...intent };
}
const need = (amount: number, item = "milk", unit = packUnit) =>
  ({ kind: "add", item, name: item, unit, amount }) as const;
const packBuy = (purchase: string, count: number, pack: { amount: number; unit: string }) =>
  ({ kind: "buy", item: "milk", unit: packUnit, amount: count, purchase, pack }) as const;

test("pack contents survive the journal and wire codecs; legacy buys still decode", () => {
  const codec = Schema.fromJsonString(Operation);
  const roundTrip = (op: Operation) =>
    Option.flatMap(Schema.encodeOption(codec)(op), Schema.decodeUnknownOption(codec));
  const packed = event(1, packBuy("p", 2, { amount: 0.5, unit: "l" }));
  expect(roundTrip(packed)).toEqual(Option.some(packed));
  expect(Schema.is(NewOperation)(packed)).toBe(true);
  const plain = event(2, { kind: "buy", item: "milk", unit: "l", amount: 1, purchase: "q" });
  expect(roundTrip(plain)).toEqual(Option.some(plain));
  const legacy = { ...plain, amount: null };
  expect(Schema.is(Operation)(legacy)).toBe(true);
});

test("pack contents must be positive and only accompany counts of packs", () => {
  const valid = event(1, packBuy("p", 1, { amount: 1, unit: "l" }));
  for (const op of [
    { ...valid, pack: { amount: 0, unit: "l" } },
    { ...valid, pack: { amount: -1, unit: "l" } },
    { ...valid, pack: { amount: Number.NaN, unit: "l" } },
    { ...valid, pack: { amount: 1, unit: "" } },
    { ...valid, pack: { amount: 1, unit: " " } },
    { ...valid, pack: { amount: 1, unit: packUnit } },
    { ...valid, amount: 0.5 },
    { ...valid, amount: null },
    { ...valid, unit: "l" },
  ]) {
    expect(Schema.is(NewOperation)(op)).toBe(false);
    expect(Schema.is(Operation)(op)).toBe(false);
  }
  expect(Schema.is(NewOperation)({ ...valid, amount: 0 })).toBe(false);
});

test("a pack need is credited by count, whatever each pack contains", () => {
  const base = [event(1, need(3))];
  const bought = projectAt(10)([
    ...base,
    event(3, packBuy("p", 1, { amount: 1, unit: "l" })),
    event(4, packBuy("q", 1, { amount: 250, unit: "ml" })),
  ]);
  expect(bought.rows[0]).toMatchObject({ unit: packUnit, due: 1, done: false });
  const done = projectAt(10)([...base, event(3, packBuy("p", 3, { amount: 2, unit: "kg" }))]);
  expect(done.rows[0]).toMatchObject({ due: 0, done: true });
  // A litre need is never credited by pack contents: there is no fixed conversion.
  const litres = projectAt(10)([
    event(1, need(1, "milk", "l")),
    event(2, packBuy("p", 2, { amount: 1, unit: "l" })),
  ]);
  expect(litres.rows[0]).toMatchObject({ unit: "l", due: 1 });
});

test("known pack sizes are most recent first, deduplicated and per item", () => {
  const ops = [
    event(1, packBuy("a", 1, { amount: 1, unit: "l" })),
    event(2, packBuy("b", 2, { amount: 500, unit: "ml" })),
    event(3, packBuy("c", 1, { amount: 1, unit: "l" })),
    event(4, { kind: "buy", item: "milk", unit: "l", amount: 2, purchase: "d" }),
    event(5, { kind: "buy", item: "milk", unit: packUnit, amount: 1, purchase: "e" }),
    event(6, { ...packBuy("f", 1, { amount: 6, unit: "ks" }), item: "eggs" }),
  ];
  const { purchases } = projectAt(10)(ops);
  expect(knownPackSizes(purchases, "milk")).toEqual([
    { amount: 1, unit: "l" },
    { amount: 500, unit: "ml" },
  ]);
  expect(knownPackSizes(purchases, "eggs")).toEqual([{ amount: 6, unit: "ks" }]);
  expect(knownPackSizes(purchases, "bread")).toEqual([]);
  expect(knownPackSizes([], "milk")).toEqual([]);
  expect(knownPackSizes("eggs")(purchases)).toEqual(knownPackSizes(purchases, "eggs"));
});

test("known pack sizes survive later sessions and forget undone purchases", () => {
  const HOUR = 3_600_000;
  const undo = event(2 * HOUR + 4, { kind: "undo", purchase: "b" }, 1);
  const ops = [
    event(1, packBuy("a", 1, { amount: 1, unit: "l" })),
    event(2 * HOUR, packBuy("b", 1, { amount: 2, unit: "l" }), 1),
  ];
  const state = projectAt(2 * HOUR + 10)([...ops, undo]);
  expect(state.trip).toBe(1);
  expect(knownPackSizes(state.purchases, "milk")).toEqual([{ amount: 1, unit: "l" }]);
  expect(knownPackSizes(projectAt(2 * HOUR + 10)(ops).purchases, "milk")[0]).toEqual({
    amount: 2,
    unit: "l",
  });
  // An undo delivered before its purchase still removes it.
  const early = projectAt(2 * HOUR + 10)([undo, ...ops]);
  expect(knownPackSizes(early.purchases, "milk")).toEqual([{ amount: 1, unit: "l" }]);
});

test("known pack sizes follow merged items and duplicate delivery", () => {
  const first = event(1, packBuy("a", 1, { amount: 1, unit: "l" }));
  const ops = [
    first,
    first,
    event(2, { ...packBuy("b", 1, { amount: 750, unit: "ml" }), item: "mleko" }),
    event(3, { kind: "merge", item: "mleko", into: "milk" }),
  ];
  const { purchases } = projectAt(10)(ops);
  expect(purchases).toHaveLength(2);
  expect(knownPackSizes(purchases, "milk")).toEqual([
    { amount: 750, unit: "ml" },
    { amount: 1, unit: "l" },
  ]);
});

test("cup purchases retain their count, learn only cup sizes and undo cleanly", () => {
  const size = { amount: 200, unit: "ml" };
  const cup = { ...packBuy("cup", 1, size), unit: "kelímek" };
  const bought = event(3, cup);
  for (const schema of [Operation, NewOperation]) {
    const accepts = Schema.is(schema);
    for (const unit of ["kelímek", "kelímky", "kelímků", "Kelimek"]) {
      expect(accepts({ ...bought, unit })).toBe(true);
    }
    expect(accepts({ ...bought, amount: 0.5 })).toBe(false);
    expect(accepts({ ...bought, pack: { amount: 2, unit: "kelímky" } })).toBe(false);
    expect(accepts({ ...bought, unit: "hrnek" })).toBe(false);
    // Older generic packs could record a number of cups as their contents.
    expect(accepts(event(4, packBuy("old", 1, { amount: 2, unit: "kelímek" })))).toBe(true);
  }
  const ops = [
    event(1, need(2, "milk", cup.unit)),
    event(2, packBuy("generic", 1, { amount: 1, unit: "l" })),
    bought,
    bought,
  ];
  const state = projectAt(10)(ops);
  expect(state.rows[0]).toMatchObject({ unit: cup.unit, due: 1 });
  expect(knownPackSizes("milk", "kelímky")(state.purchases)).toEqual([size]);
  expect(knownPackSizes(state.purchases, "milk", cup.unit)).toEqual([size]);
  expect(knownPackSizes(state.purchases, "milk", packUnit)).toEqual([{ amount: 1, unit: "l" }]);
  const undone = projectAt(10)([...ops, event(5, { kind: "undo", purchase: cup.purchase })]);
  expect(undone.rows[0]?.due).toBe(2);
  expect(knownPackSizes(undone.purchases, "milk", cup.unit)).toEqual([]);
});
