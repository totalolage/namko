import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { kitchenNeeds, projectAt } from "../src/list";
import { type Intent, NewOperation, Operation } from "../src/operations";
import { unitNames } from "../src/unit-catalog";

const HOUR = 3_600_000;

function event(at: number, intent: Intent, trip = 0): Operation {
  return { v: 1, id: String(at), membership: "m", trip, at, ...intent };
}
const can = { item: "t", name: "Loupaná rajčata", amount: 1, unit: "konzerva" };
const grams = { ...can, amount: 400, unit: "g" };
const beans = { ...can, name: "Fazole", item: "b", amount: 2, unit: "konzervy" };
const salt = { item: "s", name: "Sůl", amount: null, unit: "", toTaste: true };
const plural = event(1, {
  kind: "link",
  from: "konzerva",
  to: "konzervy",
  fromAmount: 1,
  toAmount: 1,
});
const pack = event(2, {
  kind: "link",
  from: "konzerva",
  to: "g",
  fromAmount: 1,
  toAmount: 400,
  forItem: "t",
});
const dish = event(3, {
  kind: "recipe",
  base: "",
  name: "Chilli",
  recipe: "r",
  ingredients: [can, grams, beans, salt],
});
const add = event(5, { kind: "add", ...can });
const extra = event(6, { kind: "add", ...grams });
const buy = event(7, { kind: "buy", ...grams, purchase: "p" });

test("journal round trip retains custom units, ratios and explicit taste", () => {
  const decode = Schema.decodeUnknownOption(Operation);
  const custom = event(8, { kind: "unit", unit: "špetka" });
  for (const op of [custom, plural, pack, dish])
    expect(decode(op)).toMatchObject({ _tag: "Some", value: op });
  expect(Schema.is(Operation)({ ...pack, toAmount: 0 })).toBe(false);
  expect(Schema.is(Operation)({ ...dish, ingredients: [{ ...can, toTaste: true }] })).toBe(false);
  const state = projectAt(20)([custom, dish]);
  expect(unitNames(state.units)).toContain("špetka");
  expect(unitNames(state.units)).toContain("konzervy");
  expect(state.recipes[0]?.ingredients.at(-1)).toEqual(salt);
});

test("one package measurement belongs only to its ingredient and follows a merged item", () => {
  const ops = [plural, pack, dish];
  for (const events of [ops, [dish, pack, plural, pack]]) {
    const state = projectAt(20)(events);
    const needs = kitchenNeeds([{ recipe: "r", multiplier: 1 }], state);
    expect(needs).toHaveLength(3);
    expect(needs[0]).toMatchObject({
      ...can,
      amount: 2,
      equivalent: { amount: 800, unit: "g" },
    });
    expect(needs[1]).toMatchObject({ item: "b", amount: 2 });
    expect(needs[1]?.equivalent).toBeUndefined();
    expect(needs[2]).toMatchObject(salt);
  }
  const merged = projectAt(20)([...ops, event(9, { kind: "merge", item: "t", into: "tomato" })]);
  expect(kitchenNeeds([{ recipe: "r", multiplier: 1 }], merged)[0]).toMatchObject({
    item: "tomato",
    amount: 2,
    unit: "konzerva",
  });
});

test("name only and to taste coalesce across picks, clearing the flag is a recipe edit", () => {
  const plain = { ...salt, toTaste: false };
  const other = event(5, {
    kind: "recipe",
    recipe: "other",
    name: "Salsa",
    base: "",
    ingredients: [plain],
  });
  const ops = [dish, other];
  const picks = [
    { recipe: "r", multiplier: 1 },
    { recipe: "other", multiplier: 3 },
  ];
  expect(Arr.filter(kitchenNeeds(picks, projectAt(20)(ops)), (n) => n.item === "s")).toMatchObject([
    salt,
  ]);
  const edit = event(7, {
    kind: "recipe",
    recipe: "r",
    base: "3",
    ingredients: [can, grams, beans, plain],
  });
  expect(kitchenNeeds(picks, projectAt(20)([...ops, edit])).at(-1)?.toTaste).toBeUndefined();
});

test("linked list units subtract real purchases once and carry only the remainder", () => {
  const ops = [plural, pack, add, extra, buy, buy];
  const state = projectAt(20)(ops);
  expect(state.rows).toHaveLength(1);
  expect(state.rows[0]).toMatchObject({ ...can, amount: 2, due: 1 });
  expect(state.purchases[0]).toMatchObject(grams);
  // Session rollover after idle gap carries only the 1 konzerva remainder.
  expect(projectAt(2 * HOUR)(ops).rows[0]).toMatchObject({ ...can, amount: 1, due: 1 });
  expect(projectAt(20)([...ops, event(9, { kind: "undo", purchase: "p" })]).rows[0]?.due).toBe(2);
});

test("integer oracle for recipe scaling, partial purchases and household stock", () => {
  for (const count of [1, 2, 3])
    for (const weight of [0, 50, 400])
      for (const atHome of [0, 0.5, 1]) {
        const recipe = event(3, {
          kind: "recipe",
          recipe: "r",
          name: "Chilli",
          base: "",
          ingredients: [
            { ...can, amount: count },
            { ...grams, amount: weight },
          ],
        });
        const ops = [pack, recipe, extra];
        const required = count * 400 + weight;
        const need = kitchenNeeds([{ recipe: "r", multiplier: 1 }], projectAt(20)(ops))[0];
        expect(need).toMatchObject({
          unit: "g",
          amount: required,
          current: 400,
        });
        const missing = required - atHome * 400;
        const added = event(8, { kind: "add", ...grams, amount: missing });
        expect(projectAt(20)([...ops, added, buy]).rows[0]?.due).toBe(missing);
      }
});

test("unit links do not retroactively erase an independent row or alter prior sessions", () => {
  const remove = event(7, { kind: "remove", item: "t", unit: "g" });
  const lateLink = { ...pack, at: 8 };
  expect(projectAt(20)([add, extra, remove, lateLink]).rows[0]).toMatchObject(can);
  const state = projectAt(2 * HOUR + 20)([add, extra, buy, { ...pack, trip: 1, at: 2 * HOUR }]);
  expect(state.trips.get(0)).toHaveLength(2);
  expect(state.rows).toHaveLength(1);
  expect(state.rows[0]).toMatchObject({ ...can, due: 1 });
});

test("shared restock sizes compare equivalent purchases in the most recent unit", () => {
  const first = event(10, { kind: "buy", ...can, purchase: "one" });
  const second = event(12, { kind: "buy", ...grams, purchase: "two" });
  const state = projectAt(20)([pack, first, second]);
  expect(state.restock[0]).toMatchObject({ amount: 400, unit: "g" });
  expect(state.restock[0]?.sizes).toHaveLength(1);
});

test("recipe spoon quantities retain their familiar measure and scale exactly", () => {
  const recipe = event(3, {
    kind: "recipe",
    base: "",
    name: "Dresink",
    recipe: "r",
    ingredients: [
      { ...can, item: "oil", name: "Olej", unit: "lžíce" },
      { ...can, item: "oil", name: "Olej", unit: "lžička", amount: 3 },
      { ...can, item: "spice", name: "Koření", unit: "mg", amount: 100 },
    ],
  });
  expect(kitchenNeeds([{ recipe: "r", multiplier: 1 }], projectAt(20)([recipe]))).toMatchObject([
    { unit: "lžíce", amount: 2, equivalent: { amount: 30, unit: "ml" } },
    { unit: "mg", amount: 100 },
  ]);
});

test("mixed spoons and liquid use millilitres in either order", () => {
  const ingredients = [
    { ...can, amount: 3, unit: "lžíce" },
    { ...can, amount: 100, unit: "ml" },
  ];
  for (const lines of [ingredients, [...ingredients].reverse()]) {
    const recipe = event(3, {
      kind: "recipe",
      recipe: "r",
      name: "Soup",
      base: "",
      ingredients: lines,
    });
    expect(kitchenNeeds([{ recipe: "r", multiplier: 1 }], projectAt(20)([recipe]))).toMatchObject([
      { unit: "ml", amount: 145 },
    ]);
  }
});

test("new purchases require a positive amount while legacy unmeasured buys remain readable", () => {
  for (const amount of [null, 0, -1]) {
    expect(Schema.is(NewOperation)({ ...buy, amount })).toBe(false);
  }
  expect(Schema.is(Operation)({ ...buy, amount: null, unit: "" })).toBe(true);
  expect(Schema.is(Operation)({ ...buy, amount: 0, unit: "" })).toBe(true);
  expect(Schema.is(Operation)({ ...buy, amount: -1 })).toBe(false);

  const legacyBuy: Operation = {
    v: 1,
    id: "legacy-buy",
    membership: "m",
    trip: 0,
    at: 2,
    kind: "buy",
    item: "bread",
    unit: "",
    amount: null,
    purchase: "p-legacy",
  };
  const bread = event(1, { kind: "add", item: "bread", name: "Chléb", unit: "", amount: null });
  const legacyProjected = projectAt(20)([bread, legacyBuy]);
  expect(legacyProjected.rows[0]).toMatchObject({
    item: "bread",
    due: null,
    done: true,
    usual: [],
    sizes: [],
  });
  const loaf = event(2, {
    kind: "buy",
    item: "bread",
    unit: "ks",
    amount: 1,
    purchase: "p-bread-1",
  });
  const undoLoaf = event(3, { kind: "undo", purchase: "p-bread-1" });
  const halfKilo = event(4, {
    kind: "buy",
    item: "bread",
    unit: "g",
    amount: 500,
    purchase: "p-bread-2",
  });
  const nextBread = event(
    2 * HOUR,
    { kind: "add", item: "bread", name: "Chléb", unit: "", amount: null },
    1,
  );

  expect(projectAt(20)([bread, loaf]).rows[0]).toMatchObject({
    item: "bread",
    due: null,
    done: true,
  });
  expect(projectAt(20)([bread, loaf, undoLoaf]).rows[0]).toMatchObject({
    item: "bread",
    due: null,
    done: false,
  });

  const next = projectAt(2 * HOUR + 10)([bread, loaf, undoLoaf, halfKilo, nextBread]);
  expect(next.rows[0]).toMatchObject({
    item: "bread",
    unit: "",
    due: null,
    done: false,
    usual: [{ amount: 500, unit: "g" }],
    sizes: [{ amount: 500, unit: "g" }],
  });
});

test("a purchase for a measured row does not satisfy a separate unmeasured row of the same item", () => {
  const unmeasured = event(1, {
    kind: "add",
    item: "t",
    name: "Fazole",
    unit: "",
    amount: null,
  });
  const state = projectAt(20)([unmeasured, extra, buy]);
  const measuredRow = Option.getOrUndefined(Arr.findFirst(state.rows, (row) => row.unit === "g"));
  const unmeasuredRow = Option.getOrUndefined(Arr.findFirst(state.rows, (row) => row.unit === ""));
  expect(measuredRow).toMatchObject({ due: 0, done: true });
  expect(unmeasuredRow).toMatchObject({ due: null, done: false });
});

test("discarded list rows do not teach units, but independent uses still count", () => {
  const remove = event(8, { kind: "remove", item: can.item, unit: can.unit });
  const names = (...other: Operation[]) => unitNames(projectAt(20)([remove, add, ...other]).units);
  expect(names()).not.toContain(can.unit);
  expect(names(extra, buy)).not.toContain(can.unit);
  expect(names(event(9, { kind: "unit", unit: can.unit }))).toContain(can.unit);
  expect(names(event(9, { kind: "add", ...can, item: "other" }))).toContain(can.unit);
  expect(names(event(9, { kind: "buy", ...can, purchase: "p" }))).toContain(can.unit);
  expect(names(dish)).toContain(can.unit);
  expect(names(pack)).toContain(can.unit);
  const bought = event(6, { kind: "buy", ...can, purchase: "p-bought" });
  expect(
    unitNames(projectAt(2 * HOUR + 10)([add, bought, { ...remove, trip: 1, at: 2 * HOUR }]).units),
  ).toContain(can.unit);
});
