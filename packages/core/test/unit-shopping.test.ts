import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Schema from "effect/Schema";
import { project } from "../src/list";
import { type Intent, Operation } from "../src/operations";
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

test("declared pack sizes survive recipe edits and merges without recording a purchase", () => {
  const commonPacks = [
    { amount: 400, unit: "g" },
    { amount: 0.4, unit: "kg" },
    { amount: 0.8, unit: "kg" },
    { amount: 1, unit: "krabička" },
  ];
  const created = event(1, {
    kind: "recipe",
    base: "",
    recipe: "r",
    name: "Chilli",
    ingredients: [{ ...grams, item: "old", commonPacks }],
  });
  const merge = event(2, { kind: "merge", item: "old", into: grams.item });
  const edit = event(3, { kind: "recipe", recipe: "r", base: created.id, ingredients: [salt] });
  expect(Schema.decodeOption(Operation)(created)).toMatchObject({
    _tag: "Some",
    value: created,
  });
  const ops = [created, merge, edit, extra];
  for (const events of [ops, [extra, edit, merge, created, created]]) {
    const state = project(events);
    expect(unitNames(state.units)).toContain("krabička");
    expect(state.rows[0]?.usual).toEqual([
      { amount: 400, unit: "g" },
      { amount: 800, unit: "g" },
    ]);
    expect(state.rows[0]?.due).toBe(400);
    expect(state.purchases).toEqual([]);
    expect(state.restock).toEqual([]);
  }
  const bought = project([...ops, buy]);
  expect(bought.rows[0]?.usual).toHaveLength(2);
  expect(bought.rows[0]?.sizes).toHaveLength(2);
  expect(bought.rows[0]?.due).toBe(0);
  expect(bought.purchases).toHaveLength(1);
});

test("declared sizes require positive amounts and named units", () => {
  for (const size of [
    { amount: 0, unit: "g" },
    { amount: -1, unit: "g" },
    { amount: 1, unit: " " },
    { amount: 1, unit: "" },
  ]) {
    expect(
      Schema.is(Operation)({ ...dish, ingredients: [{ ...grams, commonPacks: [size] }] }),
    ).toBe(false);
  }
});

test("a metadata set replaces declared item packs, registers their units and preserves shopping rows", () => {
  const created = event(1, {
    kind: "recipe",
    base: "",
    recipe: "r",
    name: "Chilli",
    ingredients: [
      {
        ...grams,
        commonPacks: [
          { amount: 400, unit: "g" },
          { amount: 400, unit: "G" },
          { amount: 1, unit: "krabička" },
        ],
      },
    ],
  });
  const initial = project([created, extra]);
  expect(initial.itemPacks.get(grams.item)).toEqual([
    { amount: 400, unit: "g" },
    { amount: 1, unit: "krabička" },
  ]);
  expect(initial.rows[0]?.usual).toEqual([{ amount: 400, unit: "g" }]);

  const renamed = event(2, {
    kind: "set",
    item: grams.item,
    unit: "",
    amount: null,
    name: "Červené fazole",
    photoOnly: true,
  });
  expect(project([created, extra, renamed]).itemPacks.get(grams.item)).toEqual([
    { amount: 400, unit: "g" },
    { amount: 1, unit: "krabička" },
  ]);

  const replaced = event(3, {
    kind: "set",
    item: grams.item,
    unit: "",
    amount: null,
    photoOnly: true,
    commonPacks: [
      { amount: 500, unit: "g" },
      { amount: 1, unit: "pytel" },
    ],
  });
  const updated = project([created, extra, renamed, replaced]);
  expect(unitNames(updated.units)).toContain("pytel");
  expect(updated.itemPacks.get(grams.item)).toEqual([
    { amount: 500, unit: "g" },
    { amount: 1, unit: "pytel" },
  ]);
  expect(updated.rows[0]?.usual).toEqual([{ amount: 500, unit: "g" }]);
  expect(updated.rows[0]?.due).toBe(400);

  const cleared = event(4, {
    kind: "set",
    item: grams.item,
    unit: "",
    amount: null,
    photoOnly: true,
    commonPacks: [],
  });
  const empty = project([created, extra, renamed, replaced, cleared]);
  expect(empty.itemPacks.get(grams.item)).toEqual([]);
  expect(empty.rows[0]?.usual).toEqual([]);
  expect(empty.rows[0]?.due).toBe(400);
});

test("pack edits replace only the group that existed at edit time", () => {
  const size = (amount: number) => ({ amount, unit: "g" });
  const created = event(1, {
    kind: "recipe",
    recipe: "r",
    base: "",
    ingredients: [
      { ...grams, commonPacks: [size(400)] },
      { ...grams, item: "old", commonPacks: [size(1000)] },
    ],
  });
  const edit = (at: number, item: string, amount: number) =>
    event(at, {
      kind: "set",
      item,
      amount: null,
      unit: "",
      photoOnly: true,
      commonPacks: [size(amount)],
    });
  const merge = event(3, { kind: "merge", item: "old", into: "t" });
  for (const item of ["old", "t"]) {
    const ops = [created, edit(2, item, 2000), merge];
    const expected = [size(item === "old" ? 400 : 1000), size(2000)];
    expect(project(ops).itemPacks.get("t")).toEqual(expect.arrayContaining(expected));
    expect(project([...ops, edit(4, "t", 500)]).itemPacks.get("t")).toEqual([size(500)]);
  }
});
