import { describe, expect, test } from "bun:test";
import { itemUnitGroups } from "../src/item-units";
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
    expect(milk.other).toEqual(["g", "kg", "ks", "mg"]);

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

  test("collects units from purchases, past trips, common packs, merges, global links and extraUnits", () => {
    const source = project([
      op({ kind: "add", item: "onion-old", name: "Cibule", unit: "ks", amount: 4 }),
      op({ kind: "buy", item: "onion-old", unit: "ks", amount: 4, purchase: "p1" }),
      op({ kind: "finish", everyone: true }),
      op({
        kind: "recipe",
        recipe: "r1",
        base: "",
        name: "Guláš",
        ingredients: [
          {
            item: "onion",
            name: "Cibule",
            unit: "",
            amount: null,
            commonPacks: [{ amount: 1, unit: "kg" }],
          },
        ],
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

    // Extra units (staged packs or sibling rows) resolve aliases and work even for unsaved items.
    const staged = itemUnitGroups({
      source,
      item: undefined,
      extraUnits: ["konzervy", "kusy", "neznama-jednotka"],
    });
    expect(staged.direct).toEqual(["konzervy", "ks"]);
    expect(staged.convertible).toEqual(["konzerva"]);
    expect(staged.existing).toEqual(["konzervy", "ks", "konzerva"]);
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
      itemPacks: full.itemPacks,
    };
    expect(itemUnitGroups({ source: withoutTrips, item: "onion" }).existing).toEqual(["ks"]);
  });
});
