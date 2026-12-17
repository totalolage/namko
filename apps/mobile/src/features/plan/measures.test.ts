import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import type { Need } from "../core";
import { household, ids } from "../operations-fixture";
import {
  needKey,
  needLine,
  needTitle,
  remaining,
  shortage,
  shortageAfter,
  showsStock,
  stockedShortages,
  stockOutcome,
  stockRange,
  toBuy,
  withStock,
} from "./kitchen";
import {
  emptyIngredient,
  type RecipeDraft,
  recipeChanges,
  recipeDraft,
  recipeIntent,
  selectIntent,
  withNewUnits,
} from "./plan";
import { chooseAll } from "./recipe-fixture";

const ok = <A>(
  result: { readonly ok: true; readonly value: A } | { readonly ok: false; readonly error: string },
) => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

const line = (change: Partial<RecipeDraft["ingredients"][number]>) => ({
  ...emptyIngredient,
  ...change,
});

const soup: RecipeDraft = chooseAll({ catalog: new Map(), id: ids("item") })({
  name: "Polévka",
  ingredients: [
    line({ name: "Sůl", amount: "2", unit: "g", toTaste: true }),
    line({ name: "Olej", amount: "2", unit: "LZICE" }),
    line({ name: "Rýže", amount: "1", unit: " hrnek " }),
    line({ name: "Voda", amount: "", unit: "hrnek" }),
  ],
});

describe("recipe units and to-taste ingredients", () => {
  test("to taste drops amount and unit, and typed units resolve to household names", () => {
    const intent = Option.getOrThrow(
      ok(
        recipeIntent({
          recipe: undefined,
          draft: soup,
          catalog: new Map(),
          id: ids(),
          units: ["g", "lžíce"],
        }),
      ),
    );
    expect(
      Arr.map(intent.ingredients ?? [], ({ name, amount, unit, toTaste }) => ({
        name,
        amount,
        unit,
        toTaste,
      })),
    ).toEqual([
      { name: "Sůl", amount: null, unit: "", toTaste: true },
      { name: "Olej", amount: 2, unit: "lžíce", toTaste: undefined },
      { name: "Rýže", amount: 1, unit: "hrnek", toTaste: undefined },
      { name: "Voda", amount: null, unit: "", toTaste: undefined },
    ]);
  });

  test("a to-taste row saves even when its hidden amount is not a number", () => {
    const draft = {
      name: "Sůl",
      ingredients: [line({ item: "salt", name: "Sůl", amount: "x", toTaste: true })],
    };
    const catalog = new Map([["salt", "Sůl"]]);
    expect(recipeIntent({ recipe: undefined, draft, catalog, id: ids() }).ok).toBe(true);
  });

  test("new terms are recorded before the recipe and the saved recipe keeps to taste", () => {
    const home = household();
    const sent = ok(
      withNewUnits(["g", "lžíce"])(
        recipeChanges(
          recipeIntent({
            recipe: undefined,
            draft: soup,
            catalog: home.list().catalog,
            id: ids(),
            units: ["g", "lžíce"],
          }),
        ),
      ),
    );
    expect(Arr.map(sent, (intent) => intent.kind)).toEqual(["unit", "recipe"]);
    expect(sent[0]).toEqual({ kind: "unit", unit: "hrnek" });
    for (const intent of sent) home.send("f", intent);
    const recipe = home.list().recipes[0];
    if (recipe === undefined) throw new Error("missing recipe");
    const draft = recipeDraft(recipe);
    expect(Arr.map(draft.ingredients, (i) => i.toTaste)).toEqual([true, false, false, false]);
    const untouched = recipeIntent({ recipe, draft, catalog: home.list().catalog, id: ids() });
    expect(Option.isNone(ok(untouched))).toBe(true);
    const seasoned = {
      ...draft,
      ingredients: Arr.map(draft.ingredients, (i, at) => (at === 3 ? { ...i, toTaste: true } : i)),
    };
    const edit = recipeIntent({ recipe, draft: seasoned, catalog: home.list().catalog, id: ids() });
    expect(Option.isSome(ok(edit))).toBe(true);
  });

  test("unit terms pass errors and non-recipe intents through untouched", () => {
    expect(withNewUnits([])({ ok: false, error: "x" })).toEqual({ ok: false, error: "x" });
    const check = { kind: "plan", recipe: "r", batch: "b", multiplier: 1 } as const;
    expect(withNewUnits([])({ ok: true, value: [check] })).toEqual({ ok: true, value: [check] });
  });
});

describe("kitchen stock at home (P5)", () => {
  const kitchen = () => {
    const home = household();
    home.send("f", { kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 1 });
    const draft = chooseAll({ catalog: home.list().catalog, id: ids("item") })({
      name: "Rýže",
      ingredients: [
        line({ name: "Mléko", amount: "2", unit: "l" }),
        line({ name: "Sůl", toTaste: true }),
      ],
    });
    home.send(
      "f",
      Option.getOrThrow(
        ok(recipeIntent({ recipe: undefined, draft, catalog: home.list().catalog, id: ids() })),
      ),
    );
    const recipe = home.list().recipes[0];
    if (recipe === undefined) throw new Error("missing recipe");
    home.send("f", selectIntent(ids("b"))(recipe));
    const needs = home.list().kitchen;
    const find = (name: string): Need => {
      const need = Arr.findFirst(needs, (n) => n.name === name).pipe(Option.getOrUndefined);
      if (need === undefined) throw new Error(name);
      return need;
    };
    return { needs, milk: find("Mléko"), salt: find("Sůl") };
  };

  test("home stock subtracts from the shortfall down to a zero remainder", () => {
    const { milk, salt } = kitchen();
    expect(salt).toMatchObject({ amount: null, toTaste: true });
    expect(stockRange(milk)).toEqual({ max: 2, step: 0.1 });
    expect(stockRange(salt)).toEqual({ max: 0, step: 1 });
    expect(shortage(milk)).toBe("2");
    expect(remaining(0.5)(milk)).toBe(1.5);
    expect(shortageAfter(0.5)(milk)).toBe("1,5");
    expect(remaining(2)(milk)).toBe(0);
    expect(remaining(5)(milk)).toBe(0);
    expect(remaining(1)(salt)).toBeNull();
    expect(shortageAfter(1)(salt)).toBe("");
  });

  test("only checked needs with something left to buy continue", () => {
    const { needs, milk, salt } = kitchen();
    const missing = new Set([needKey(milk), needKey(salt)]);
    expect(toBuy({ needs, missing, stock: new Map() })).toEqual([milk, salt]);
    const half = withStock({ need: milk, amount: 1.5 })(new Map());
    expect(toBuy({ needs, missing, stock: half })).toEqual([milk, salt]);
    expect(stockedShortages(half)([milk]).get(needKey(milk))).toBe("0,5");
    const plenty = withStock({ need: milk, amount: 2 })(half);
    expect(toBuy({ needs, missing, stock: plenty })).toEqual([salt]);
    const prior = { ...milk, share: 2, current: 2, proposed: 2 };
    expect(toBuy({ needs: [prior], missing, stock: plenty })).toEqual([prior]);
    expect(needKey({ ...salt, amount: 1 })).not.toBe(needKey(salt));
    expect(toBuy({ needs, missing: new Set(), stock: plenty })).toEqual([]);
  });

  test("rows read their total, its equivalent, to taste and the stock outcome", () => {
    const { milk, salt } = kitchen();
    const quantity = (q: { readonly amount: number | null; readonly unit: string }) =>
      q.amount === null ? "" : `${q.amount} ${q.unit}`;
    expect(needTitle(quantity)(milk)).toBe("Mléko · 2 l");
    expect(needTitle(quantity)(salt)).toBe("Sůl");
    expect(needLine(quantity)(milk)).toBe("Na seznamu 1 l");
    expect(needLine(quantity)({ ...milk, equivalent: { amount: 2000, unit: "ml" } })).toBe(
      "2000 ml celkem · Na seznamu 1 l",
    );
    expect(needLine(quantity)(salt)).toBe("Podle chuti");
    const missing = new Set([needKey(milk), needKey(salt)]);
    expect(showsStock(missing)(milk)).toBe(true);
    expect(showsStock(missing)(salt)).toBe(false);
    expect(showsStock(new Set())(milk)).toBe(false);
    expect(stockOutcome(quantity)(0.5)(milk)).toEqual({ label: "Dokoupit", amount: "1.5 l" });
    expect(stockOutcome(quantity)(2)(milk)).toEqual({ label: "Máme dost", amount: "" });
  });
});
