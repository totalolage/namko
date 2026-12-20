import { describe, expect, test } from "bun:test";
import { itemUnitGroups, shoppingUnitGroups } from "../src/item-units";
import { projectAt } from "../src/list";
import type { Intent, Operation } from "../src/operations";
import { unitNames } from "../src/unit-catalog";

let seq = 0;
const op = (body: Intent): Operation => ({
  v: 1,
  id: `op-${++seq}`,
  membership: "m1",
  trip: 0,
  at: seq * 1000,
  ...body,
});

const project = (ops: readonly Operation[]) => projectAt(100_000)(ops);

describe("itemUnitGroups", () => {
  test("returns no existing section when item is missing or has only unmeasured usage", () => {
    const source = project([
      op({ kind: "add", item: "salt", name: "Sůl", unit: "", amount: null }),
      op({ kind: "unit", unit: "balení" }),
    ]);
    const all = unitNames(source.units);
    expect(itemUnitGroups({ source, item: undefined })).toEqual({
      direct: [],
      convertible: [],
      existing: [],
      other: all,
    });
    expect(itemUnitGroups({ source, item: "salt" })).toEqual({
      direct: [],
      convertible: [],
      existing: [],
      other: all,
    });
  });

  test("puts ks at the top for onions bought or used in pieces without pulling unrelated units", () => {
    const source = project([
      op({ kind: "unit", unit: "balení" }),
      op({ kind: "unit", unit: "kelímek" }),
      op({ kind: "add", item: "onion", name: "Cibule", unit: "ks", amount: 3 }),
    ]);
    const groups = itemUnitGroups({ source, item: "onion" });
    expect(groups.direct).toEqual(["ks"]);
    expect(groups.convertible).toEqual([]);
    expect(groups.existing).toEqual(["ks"]);
    expect(groups.other).not.toContain("ks");
    expect(groups.existing.length + groups.other.length).toBe(unitNames(source.units).length);
  });

  test("includes convertible standard units after direct units for weight and volume items", () => {
    const source = project([
      op({
        kind: "recipe",
        recipe: "r1",
        base: "",
        name: "Palačinky",
        ingredients: [
          { item: "milk", name: "Mléko", unit: "l", amount: 1 },
          { item: "flour", name: "Mouka", unit: "g", amount: 250 },
        ],
      }),
    ]);
    const milk = itemUnitGroups({ source, item: "milk" });
    expect(milk.direct).toEqual(["l"]);
    expect(milk.convertible).toEqual(["dl", "lžíce", "lžička", "ml"]);
    expect(milk.existing).toEqual(["l", "dl", "lžíce", "lžička", "ml"]);
    expect(milk.other).toEqual(["balení", "g", "kg", "ks", "mg"]);

    const flour = itemUnitGroups({ source, item: "flour" });
    expect(flour.direct).toEqual(["g"]);
    expect(flour.convertible).toEqual(["kg", "mg"]);
    expect(flour.existing).toEqual(["g", "kg", "mg"]);
    expect(flour.other).not.toContain("g");
    expect(flour.other).not.toContain("kg");
  });

  test("includes item-specific conversion links only for that item, including anchor-to-anchor links", () => {
    const source = project([
      op({ kind: "add", item: "onion", name: "Cibule", unit: "ks", amount: 2 }),
      op({ kind: "add", item: "tomato", name: "Rajčata", unit: "", amount: null }),
      op({ kind: "add", item: "chicken", name: "Kuřecí", unit: "g", amount: 500 }),
      op({ kind: "unit", unit: "konzerva" }),
      op({
        kind: "link",
        from: "ks",
        to: "g",
        fromAmount: 1,
        toAmount: 120,
        forItem: "onion",
      }),
      op({
        kind: "link",
        from: "konzerva",
        to: "g",
        fromAmount: 1,
        toAmount: 400,
        forItem: "tomato",
      }),
    ]);

    // Onions: ks is direct (first), g/kg/mg are convertible via the item link.
    const onion = itemUnitGroups({ source, item: "onion" });
    expect(onion.direct).toEqual(["ks"]);
    expect(onion.convertible).toEqual(["g", "kg", "mg"]);
    expect(onion.existing).toEqual(["ks", "g", "kg", "mg"]);
    expect(onion.other).toContain("konzerva");

    // Tomatoes: package link alone surfaces konzerva first, then g/kg/mg.
    const tomato = itemUnitGroups({ source, item: "tomato" });
    expect(tomato.direct).toEqual(["konzerva"]);
    expect(tomato.convertible).toEqual(["g", "kg", "mg"]);
    expect(tomato.existing).toEqual(["konzerva", "g", "kg", "mg"]);
    expect(tomato.other).toContain("ks");

    // Chicken: weight units only; tomato's konzerva link must not leak to chicken.
    const chicken = itemUnitGroups({ source, item: "chicken" });
    expect(chicken.direct).toEqual(["g"]);
    expect(chicken.convertible).toEqual(["kg", "mg"]);
    expect(chicken.other).toContain("konzerva");
    expect(chicken.other).toContain("ks");
  });

  test("catches anchor-to-anchor item links even when the item has no recipe or purchase yet", () => {
    const source = project([
      op({ kind: "add", item: "lemon", name: "Citron", unit: "", amount: null }),
      op({
        kind: "link",
        from: "ks",
        to: "g",
        fromAmount: 1,
        toAmount: 90,
        forItem: "lemon",
      }),
    ]);
    const lemon = itemUnitGroups({ source, item: "lemon" });
    expect(lemon.direct).toEqual([]);
    expect(lemon.convertible).toEqual(["g", "kg", "ks", "mg"]);
    expect(lemon.existing).toEqual(["g", "kg", "ks", "mg"]);
  });

  test("collects units from purchases, past trips, recipes, merges, global links and extraUnits while deduplicating variants", () => {
    const source = project([
      op({ kind: "add", item: "onion-old", name: "Cibule", unit: "ks.", amount: 4 }),
      op({ kind: "buy", item: "onion-old", unit: "ks.", amount: 4, purchase: "p1" }),
      op({ kind: "finish", everyone: true }),
      op({
        kind: "recipe",
        recipe: "r1",
        base: "",
        name: "Guláš",
        ingredients: [{ item: "onion", name: "Cibule", unit: "kg", amount: 1 }],
      }),
      op({ kind: "merge", item: "onion-old", into: "onion" }),
      op({ kind: "unit", unit: "konzerva" }),
      op({ kind: "unit", unit: "konzervy" }),
      op({ kind: "link", from: "konzerva", to: "konzervy", fromAmount: 1, toAmount: 1 }),
    ]);

    const onion = itemUnitGroups({ source, item: "onion" });
    expect(onion.direct).toEqual(["kg", "ks"]);
    expect(onion.convertible).toEqual(["g", "mg"]);
    expect(onion.existing).toEqual(["kg", "ks", "g", "mg"]);
    expect(onion.other).not.toContain("ks.");
    expect(onion.other).not.toContain("konzervy");

    // Extra units (sibling rows) resolve aliases and 1:1 linked variants to canonical units.
    const staged = itemUnitGroups({
      source,
      item: undefined,
      extraUnits: ["konzervy", "kusy", "neznama-jednotka"],
    });
    expect(staged.direct).toEqual(["konzerva", "ks"]);
    expect(staged.convertible).toEqual([]);
    expect(staged.existing).toEqual(["konzerva", "ks"]);
    expect(staged.other).not.toContain("konzervy");
  });

  test("falls back to source.rows when trips map is omitted", () => {
    const full = project([
      op({ kind: "add", item: "onion", name: "Cibule", unit: "ks", amount: 2 }),
    ]);
    const withoutTrips = {
      units: full.units,
      recipes: full.recipes,
      rows: full.rows,
      purchases: full.purchases,
    };
    expect(itemUnitGroups({ source: withoutTrips, item: "onion" }).existing).toEqual(["ks"]);
  });
});

describe("shopping unit shortcuts", () => {
  const source = project([
    op({ kind: "unit", unit: "arch" }),
    op({ kind: "add", item: "book", name: "Omalovánky", amount: 2, unit: "ks" }),
    op({ kind: "add", item: "milk", name: "Mléko", amount: 1, unit: "l" }),
    op({ kind: "add", item: "paper", name: "Papír", amount: 20, unit: "arch" }),
  ]);
  test("starts with pieces and packs, then common measurements", () => {
    expect(shoppingUnitGroups({ source, item: undefined }).existing).toEqual([
      "ks",
      "balení",
      "g",
      "kg",
      "ml",
      "l",
    ]);
  });
  test("keeps every unit reachable once even for count-only and custom items", () => {
    for (const [item, expected] of [
      ["book", ["ks", "balení"]],
      ["milk", ["l", "ks", "balení", "ml"]],
      ["paper", ["arch", "ks", "balení"]],
    ] as const) {
      const { existing, other } = shoppingUnitGroups({ source, item });
      expect(existing).toEqual(expected);
      expect(existing.length + other.length).toBe(unitNames(source.units).length);
      expect(new Set([...existing, ...other])).toEqual(new Set(unitNames(source.units)));
    }
  });
});

test("pack contents suggest their own unit for that item without a permanent conversion", () => {
  const source = project([
    op({
      kind: "buy",
      purchase: "tea-1",
      item: "tea",
      unit: "balení",
      amount: 2,
      pack: { amount: 20, unit: "sáček" },
    }),
  ]);
  const tea = shoppingUnitGroups({ source, item: "tea" });
  expect(tea.direct).toContain("sáček");
  expect(tea.existing).toContain("balení");
  expect(shoppingUnitGroups({ source, item: "milk" }).other).toContain("sáček");
});
