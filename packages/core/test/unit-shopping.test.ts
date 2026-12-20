import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { project } from "../src/list";
import { type Intent, NewOperation, Operation } from "../src/operations";
import { unitNames } from "../src/unit-catalog";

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
const plan = event(4, { kind: "plan", recipe: "r", batch: "a", multiplier: 1 });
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
  const state = project([custom, dish]);
  expect(unitNames(state.units)).toContain("špetka");
  expect(unitNames(state.units)).toContain("konzervy");
  expect(state.recipes[0]?.ingredients.at(-1)).toEqual(salt);
});
test("one package measurement belongs only to its ingredient and follows a merged item", () => {
  const ops = [plural, pack, dish, plan];
  for (const events of [ops, [plan, dish, pack, plural, pack]]) {
    const state = project(events);
    expect(state.kitchen).toHaveLength(3);
    expect(state.kitchen[0]).toMatchObject({
      ...can,
      amount: 2,
      equivalent: { amount: 800, unit: "g" },
    });
    expect(state.kitchen[1]).toMatchObject({ item: "b", amount: 2 });
    expect(state.kitchen[1]?.equivalent).toBeUndefined();
    expect(state.kitchen[2]).toMatchObject(salt);
  }
  const merged = project([...ops, event(9, { kind: "merge", item: "t", into: "tomato" })]);
  expect(merged.kitchen[0]).toMatchObject({ item: "tomato", amount: 2, unit: "konzerva" });
});
test("name only and to taste coalesce across batches, clearing the flag is a recipe edit", () => {
  const plain = { ...salt, toTaste: false };
  const other = event(5, {
    kind: "recipe",
    recipe: "other",
    name: "Salsa",
    base: "",
    ingredients: [plain],
  });
  const more = event(6, { kind: "plan", recipe: "other", batch: "b", multiplier: 3 });
  const ops = [dish, plan, other, more];
  expect(Arr.filter(project(ops).kitchen, (n) => n.item === "s")).toMatchObject([salt]);
  const edit = event(7, {
    kind: "recipe",
    recipe: "r",
    base: "3",
    ingredients: [can, grams, beans, plain],
  });
  expect(project([...ops, edit]).kitchen.at(-1)?.toTaste).toBeUndefined();
});
test("linked list units subtract real purchases once and carry only the remainder", () => {
  const ops = [plural, pack, add, extra, buy, buy];
  const state = project(ops);
  expect(state.rows).toHaveLength(1);
  expect(state.rows[0]).toMatchObject({ ...can, amount: 2, due: 1 });
  expect(state.purchases[0]).toMatchObject(grams);
  const close = event(8, { kind: "finish", everyone: true });
  expect(project([...ops, close]).rows[0]).toMatchObject({ ...can, due: 1 });
  expect(project([...ops, event(9, { kind: "undo", purchase: "p" })]).rows[0]?.due).toBe(2);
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
        const ops = [pack, recipe, plan, extra];
        const required = count * 400 + weight;
        expect(project(ops).kitchen[0]).toMatchObject({
          unit: "g",
          amount: required,
          current: 400,
          proposed: 400 + required,
        });
        const share = required - atHome * 400;
        const check = event(8, {
          kind: "check",
          ...grams,
          amount: 400 + share,
          share,
          expected: required,
        });
        expect(project([...ops, check, buy]).rows[0]?.due).toBe(share);
      }
});
test("linking after independent checks combines both shares without changing the list total", () => {
  const a = event(5, { kind: "check", ...can, share: 1, expected: 1 });
  const b = event(6, { kind: "check", ...grams, share: 400, expected: 400 });
  const link = { ...pack, at: 9 };
  const ops = [dish, plan, a, b, link];
  const state = project(ops);
  expect(state.rows[0]).toMatchObject({ ...can, amount: 2 });
  expect(state.kitchen[0]).toMatchObject({
    ...can,
    amount: 2,
    share: 2,
    current: 2,
    changed: false,
  });
  expect(state.kitchen).toHaveLength(3);
  expect(
    project([...ops, event(10, { kind: "set", ...grams, amount: 400 })]).kitchen[0],
  ).toMatchObject({ amount: 800, share: 800, current: 400, changed: false });
});
test("unit links do not retroactively erase an independent row or alter prior trips", () => {
  const remove = event(7, { kind: "remove", item: "t", unit: "g" });
  const lateLink = { ...pack, at: 8 };
  expect(project([add, extra, remove, lateLink]).rows[0]).toMatchObject(can);
  const close = event(9, { kind: "finish", everyone: true });
  const state = project([add, extra, buy, close, { ...pack, trip: 1, at: 10 }]);
  expect(state.trips.get(0)).toHaveLength(2);
  expect(state.rows).toHaveLength(1);
  expect(state.rows[0]).toMatchObject({ ...can, due: 1 });
});
test("shared restock sizes compare equivalent purchases in the most recent unit", () => {
  const first = event(10, { kind: "buy", ...can, purchase: "one" });
  const second = event(12, { kind: "buy", ...grams, purchase: "two" });
  const state = project([pack, first, second]);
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
  expect(project([recipe, plan]).kitchen).toMatchObject([
    { unit: "lžíce", amount: 2, equivalent: { amount: 30, unit: "ml" } },
    { unit: "mg", amount: 100 },
  ]);
});

test("full stock clears the last recipe share without leaving a finished zero row", () => {
  const started = [dish, plan, event(5, { kind: "check", ...can, share: 1, expected: 1 })];
  const covered = event(6, { kind: "check", ...can, amount: 0, share: 0, expected: 1 });
  const state = project([...started, covered]);
  expect(state.rows).toEqual([]);
  expect(state.kitchen[0]).toMatchObject({ reviewed: true, changed: false, share: 0 });
  const direct = { ...covered, amount: 2 };
  expect(project([...started, direct]).rows[0]?.due).toBe(2);
});

test("checking seasoning to taste cannot erase an existing unitless count", () => {
  const count = event(5, { kind: "add", name: "Sůl", item: "s", unit: "", amount: 2 });
  const taste = event(6, {
    kind: "check",
    name: "Sůl",
    item: "s",
    unit: "",
    amount: null,
    share: null,
    expected: null,
  });
  expect(project([dish, plan, count, taste]).rows[0]?.due).toBe(2);
});

test("seasoning and a unitless count in the same plan keep independent review state", () => {
  const count = { item: "s", name: "Sůl", unit: "", amount: 2 };
  const recipe = event(3, {
    kind: "recipe",
    base: "",
    name: "Sůl",
    recipe: "r",
    ingredients: [salt, count],
  });
  const measured = event(5, { kind: "check", ...count, share: 2, expected: 2 });
  const taste = event(6, { kind: "check", ...count, amount: null, share: null, expected: null });
  const state = project([recipe, plan, measured, taste]);
  expect(state.rows[0]?.due).toBe(2);
  expect(state.kitchen).toMatchObject([
    { reviewed: true, changed: false, share: null },
    { reviewed: true, changed: false, share: 2 },
  ]);
});

test("clearing a kilogram check after halving the recipe reviews the gram requirement", () => {
  const potato = { ...grams, amount: 1500 };
  const ops = [
    event(3, { kind: "recipe", recipe: "r", name: "Soup", base: "", ingredients: [potato] }),
    plan,
    event(5, { kind: "check", ...potato, unit: "kg", amount: 1.5, expected: 1.5, share: 1.5 }),
    event(6, { kind: "plan", recipe: "r", batch: "a", multiplier: 0.5 }),
    event(7, { kind: "check", ...potato, unit: "kg", amount: 0, expected: 0.75, share: 0 }),
  ];
  const state = project(ops);
  expect(state.rows).toEqual([]);
  expect(state.kitchen).toMatchObject([
    { unit: "g", amount: 750, reviewed: true, changed: false, share: 0 },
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
    expect(project([recipe, plan]).kitchen).toMatchObject([{ unit: "ml", amount: 145 }]);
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
  const legacyProjected = project([bread, legacyBuy]);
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
  const finish = event(5, { kind: "finish", everyone: true });
  const nextBread = {
    ...event(6, { kind: "add", item: "bread", name: "Chléb", unit: "", amount: null }),
    trip: 1,
  };

  expect(project([bread, loaf]).rows[0]).toMatchObject({ item: "bread", due: null, done: true });
  expect(project([bread, loaf, undoLoaf]).rows[0]).toMatchObject({
    item: "bread",
    due: null,
    done: false,
  });

  const next = project([bread, loaf, undoLoaf, halfKilo, finish, nextBread]);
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
  const state = project([unmeasured, extra, buy]);
  const measuredRow = Option.getOrUndefined(Arr.findFirst(state.rows, (row) => row.unit === "g"));
  const unmeasuredRow = Option.getOrUndefined(Arr.findFirst(state.rows, (row) => row.unit === ""));
  expect(measuredRow).toMatchObject({ due: 0, done: true });
  expect(unmeasuredRow).toMatchObject({ due: null, done: false });
});

test("discarded list rows do not teach units, but independent uses still count", () => {
  const remove = event(8, { kind: "remove", item: can.item, unit: can.unit });
  const names = (...other: Operation[]) => unitNames(project([remove, add, ...other]).units);
  expect(names()).not.toContain(can.unit);
  expect(names(extra, buy)).not.toContain(can.unit);
  expect(names(event(9, { kind: "unit", unit: can.unit }))).toContain(can.unit);
  expect(names(event(9, { kind: "add", ...can, item: "other" }))).toContain(can.unit);
  expect(names(event(9, { kind: "buy", ...can, purchase: "p" }))).toContain(can.unit);
  expect(names(dish)).toContain(can.unit);
  expect(names(pack)).toContain(can.unit);
  const close = event(6, { kind: "finish", everyone: true });
  expect(unitNames(project([add, close, { ...remove, trip: 1 }]).units)).toContain(can.unit);
});
