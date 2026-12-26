import { afterEach, describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { setLocale } from "../../locale";
import { kitchenNeeds, type Need } from "../core";
import { household, ids } from "../operations-fixture";
import { kitchenAdditions, needDetail, needGroups, needKey, toggleKey } from "./kitchen";
import { ingredientSuggestions } from "./new-ingredient";
import {
  changeIngredients,
  changePicks,
  chosen,
  cookbookColumns,
  dishes,
  emptyIngredient,
  formatMultiplier,
  ingredientRows,
  nextFocusTarget,
  type RecipeDraft,
  recipeChanges,
  recipeDraft,
  recipeIntent,
  recipeTitle,
  removeIngredientLabel,
  rowExtraUnits,
  rowQuery,
  searched,
  withIngredient,
  withNewRow,
  withNewUnits,
  withoutRow,
  withRow,
} from "./plan";

const must = <A>(value: A | undefined): A => {
  if (value === undefined) throw new Error("missing value");
  return value;
};

const ok = <A>(
  result: { readonly ok: true; readonly value: A } | { readonly ok: false; readonly error: string },
) => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

function saveRecipe(
  home: ReturnType<typeof household>,
  name: string,
  ingredients: readonly { name: string; amount: string; unit: string }[],
) {
  const catalog = home.list().catalog;
  const draft: RecipeDraft = {
    name,
    ingredients: Arr.map(ingredients, (i) => ({ ...emptyIngredient, ...i })),
  };
  const intent = ok(recipeIntent({ recipe: undefined, draft, catalog, id: ids(name) }));
  home.send("f", Option.getOrThrow(intent));
  return must(
    Arr.findFirst(home.list().recipes, (r) => r.name === name).pipe(Option.getOrUndefined),
  );
}

const milkOf = (needs: readonly Need[]) =>
  must(Arr.findFirst(needs, (n) => n.name === "Mléko").pipe(Option.getOrUndefined));

describe("recipes (P0–P3, P8)", () => {
  test("a household starts with no recipes and saves name-only ingredients", () => {
    const home = household();
    expect(home.list().recipes).toEqual([]);
    const recipe = saveRecipe(home, "Bramboráky", [{ name: "Brambory", amount: "", unit: "" }]);
    expect(recipe.ingredients).toMatchObject([{ name: "Brambory", amount: null, unit: "" }]);
    expect(
      Arr.map(dishes({ recipes: home.list().recipes, picks: [], query: "bramb" }), (d) => d.name),
    ).toEqual(["Bramboráky"]);
    expect(dishes({ recipes: home.list().recipes, picks: [], query: "rýže" })).toEqual([]);
  });

  test("saving keeps chosen item identity, resolves typed catalog matches, mints new items and rejects stale or overlong ones", () => {
    const catalog = new Map([
      ["a", "Mléko"],
      ["b", "Mléko"],
    ]);
    const kasha = (ingredients: RecipeDraft["ingredients"]) => ({ name: "Kaše", ingredients });
    const saved = Option.getOrThrow(
      ok(
        recipeIntent({
          recipe: undefined,
          draft: kasha([{ ...emptyIngredient, item: "b", name: "mleko", amount: "2", unit: "l" }]),
          catalog,
          id: ids(),
        }),
      ),
    );
    expect(saved.ingredients).toEqual([{ item: "b", name: "Mléko", amount: 2, unit: "l" }]);
    const typedExisting = Option.getOrThrow(
      ok(
        recipeIntent({
          recipe: undefined,
          draft: kasha([{ ...emptyIngredient, name: " mleko " }]),
          catalog,
          id: ids("n"),
        }),
      ),
    );
    expect(typedExisting.ingredients).toEqual([
      { item: "a", name: "Mléko", amount: null, unit: "" },
    ]);
    const typedNew = Option.getOrThrow(
      ok(
        recipeIntent({
          recipe: undefined,
          draft: kasha([
            { ...emptyIngredient, name: "  Kečup " },
            { ...emptyIngredient, name: "kečup", amount: "2", unit: "lžíce" },
          ]),
          catalog,
          id: ids("n"),
        }),
      ),
    );
    expect(typedNew.ingredients).toEqual([
      { item: "n-1", name: "Kečup", amount: null, unit: "" },
      { item: "n-1", name: "Kečup", amount: 2, unit: "lžíce" },
    ]);
    const overlong = kasha([{ ...emptyIngredient, name: Str.repeat(257)("a") }]);
    expect(recipeIntent({ recipe: undefined, draft: overlong, catalog, id: ids() })).toEqual({
      ok: false,
      error: "Název může mít nejvýš 256 znaků.",
    });
    const gone = kasha([{ ...emptyIngredient, item: "merged", name: "Smetana" }]);
    expect(recipeIntent({ recipe: undefined, draft: gone, catalog, id: ids() })).toEqual({
      ok: false,
      error: "Surovina „Smetana“ už v domácnosti není. Vyberte ji znovu.",
    });
    const blank = kasha([{ ...emptyIngredient, name: "  " }]);
    expect(ok(recipeIntent({ recipe: undefined, draft: blank, catalog, id: ids() }))).toMatchObject(
      Option.some({ ingredients: [] }),
    );
  });

  test("editing one ingredient preserves the exact amounts of the other rows", () => {
    const home = household();
    const recipe = saveRecipe(home, "Chléb", [
      { name: "Mouka", amount: "10000,1234", unit: "g" },
      { name: "Sůl", amount: "2", unit: "g" },
    ]);
    const original = recipeDraft(recipe);
    const next = { ...must(original.ingredients[1]), toTaste: true };
    const draft = withIngredient({ index: 1, next })(original);
    const edit = Option.getOrThrow(
      ok(recipeIntent({ recipe, draft, catalog: home.list().catalog, id: ids() })),
    );
    expect(edit.ingredients).toMatchObject([
      { name: "Mouka", amount: 10000.1234, unit: "g" },
      { name: "Sůl", amount: null, unit: "", toTaste: true },
    ]);
  });

  test("edits submit only changed fields from their base version", () => {
    const home = household();
    const recipe = saveRecipe(home, "Boršč", [{ name: "Brambory", amount: "500", unit: "g" }]);
    const draft = recipeDraft(recipe);
    expect(draft.ingredients[0]).toMatchObject({ name: "Brambory", amount: "500", unit: "g" });
    const unchanged = ok(recipeIntent({ recipe, draft, catalog: home.list().catalog, id: ids() }));
    expect(Option.isNone(unchanged)).toBe(true);
    const renamed = ok(
      recipeIntent({
        recipe,
        draft: { ...draft, name: "Boršč babičky" },
        catalog: home.list().catalog,
        id: ids(),
      }),
    );
    expect(Option.getOrThrow(renamed)).toEqual({
      kind: "recipe",
      recipe: recipe.recipe,
      base: recipe.base,
      name: "Boršč babičky",
    });
    const more = {
      ...draft,
      ingredients: [...draft.ingredients, { ...emptyIngredient, name: "Kopr" }],
    };
    const edited = Option.getOrThrow(
      ok(recipeIntent({ recipe, draft: more, catalog: home.list().catalog, id: ids("k") })),
    );
    expect(edited.name).toBeUndefined();
    expect(edited.ingredients).toHaveLength(2);
    expect(
      recipeIntent({ recipe, draft: { ...draft, name: " " }, catalog: new Map(), id: ids() }).ok,
    ).toBe(false);
    const bad = {
      ...draft,
      ingredients: [{ ...emptyIngredient, item: "salt", name: "Sůl", amount: "hodně" }],
    };
    expect(recipeIntent({ recipe, draft: bad, catalog: new Map(), id: ids() })).toEqual({
      ok: false,
      error: "Množství u „Sůl“ musí být číslo.",
    });
  });

  test("selection adds an undated batch at 1× and multipliers scale measured ingredients", () => {
    const home = household();
    const recipe = saveRecipe(home, "Mléčná rýže", [
      { name: "Mléko", amount: "2", unit: "l" },
      { name: "Skořice", amount: "", unit: "" },
    ]);
    const more = { recipe: recipe.recipe, quantity: "more" } as const;
    const one = changePicks(more)([]);
    const two = changePicks(more)(one);
    expect(one).toEqual([{ recipe: recipe.recipe, multiplier: 1 }]);
    expect(kitchenNeeds(two, home.list())).toMatchObject([{ amount: 4 }, { amount: null }]);
    expect(changePicks({ ...more, quantity: "less" })(two)).toEqual(one);
    expect(changePicks({ ...more, quantity: "less" })(one)).toEqual([]);
    const half = changePicks({ ...more, quantity: 0.5 })(two);
    expect(kitchenNeeds(half, home.list())).toMatchObject([{ amount: 1 }, { amount: null }]);
    expect(formatMultiplier(0.5)).toBe("½×");
    expect(formatMultiplier(1.5)).toBe("1,5×");
    expect(home.operations).toHaveLength(1);
    expect(home.list().rows).toEqual([]);
  });
});

describe("temporary kitchen check", () => {
  test("only the chosen shortfall reaches the journal and clearing picks leaves the new total", () => {
    const home = household();
    home.send("f", { kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 1 });
    const recipe = saveRecipe(home, "Kaše", [{ name: "Mléko", amount: "2", unit: "l" }]);
    const picks = changePicks({ recipe: recipe.recipe, quantity: "more" })([]);
    const needs = kitchenNeeds(picks, home.list());
    const need = milkOf(needs);
    expect(needDetail(need)).toBe("Na seznamu 1 l");
    const additions = kitchenAdditions({
      needs,
      missing: new Set([needKey(need)]),
      stock: new Map([[needKey(need), 0.5]]),
    });
    expect(additions).toEqual([
      { kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 1.5 },
    ]);
    for (const addition of additions) home.send("f", addition);
    expect(kitchenNeeds(changePicks("clear")(picks), home.list())).toEqual([]);
    expect(home.list().rows[0]?.due).toBe(2.5);
    expect(Arr.map(home.operations, (op) => op.kind)).toEqual(["add", "recipe", "add"]);
  });

  test("groups exact conversions by item, keeps counts apart and confirms a smaller shortfall", () => {
    const home = household();
    const borsc = saveRecipe(home, "Boršč", [{ name: "Brambory", amount: "500", unit: "g" }]);
    const varenyky = saveRecipe(home, "Varenyky", [
      { name: "Brambory", amount: "1", unit: "kg" },
      { name: "Brambory", amount: "3", unit: "ks" },
      { name: "Kopr", amount: "", unit: "" },
    ]);
    const first = changePicks({ recipe: borsc.recipe, quantity: "more" })([]);
    const picks = changePicks({ recipe: varenyky.recipe, quantity: "more" })(first);
    expect(
      dishes({ recipes: home.list().recipes, picks: first, query: "", selectedOnly: true }),
    ).toEqual([borsc]);
    const needs = kitchenNeeds(picks, home.list());
    const groups = needGroups(needs);
    const potatoes = must(
      Arr.findFirst(groups, (g) => g.name === "Brambory").pipe(Option.getOrUndefined),
    );
    expect(Arr.map(potatoes.needs, (n) => [n.amount, n.unit])).toEqual([
      [1.5, "kg"],
      [3, "ks"],
    ]);
    const dill = must(Arr.findFirst(needs, (n) => n.name === "Kopr").pipe(Option.getOrUndefined));
    expect(needDetail(dill)).toBe("");
    const picked = toggleKey(needKey(dill))(new Set());
    expect([...picked]).toEqual([needKey(dill)]);
    expect([...toggleKey(needKey(dill))(picked)]).toEqual([]);
    const key = needKey(must(potatoes.needs[0]));
    const intents = kitchenAdditions({
      needs,
      missing: toggleKey(key)(picked),
      stock: new Map([[key, 0.5]]),
    });
    for (const intent of intents) home.send("f", intent);
    expect(Arr.map(home.list().rows, (r) => [r.name, r.amount, r.unit])).toEqual([
      ["Brambory", 1, "kg"],
      ["Kopr", null, ""],
    ]);
  });
});

describe("recipe editor (P3, P8)", () => {
  test("adds and replaces ingredients and sends only real changes", () => {
    const draft = recipeDraft(undefined);
    const added = withIngredient({ index: draft.ingredients.length, next: emptyIngredient })(draft);
    expect(added.ingredients).toHaveLength(draft.ingredients.length + 1);
    const named = withIngredient({ index: 0, next: { ...emptyIngredient, name: "Mouka" } })(added);
    expect(named.ingredients[0]?.name).toBe("Mouka");
    expect(named.ingredients).toHaveLength(added.ingredients.length);
    expect(recipeTitle(undefined)).toBe("Nový recept");
    expect(recipeChanges({ ok: true, value: Option.none() })).toEqual({ ok: true, value: [] });
    expect(recipeChanges({ ok: false, error: "x" })).toEqual({ ok: false, error: "x" });
    const created = recipeIntent({
      recipe: undefined,
      draft: { ...named, name: "Lívance" },
      catalog: new Map(),
      id: ids("r"),
    });
    const sent = recipeChanges(created);
    expect(sent.ok && sent.value).toHaveLength(1);
  });
});

describe("choosing and creating ingredients", () => {
  test("a row searches until an item is chosen and keeps its measure through every choice", () => {
    const row = { ...emptyIngredient, item: "milk", name: "Mléko", amount: "2", unit: "l" };
    expect(rowQuery(row)).toBe("");
    const typed = searched("mle")(row);
    expect(typed).toEqual({ ...row, item: undefined, name: "mle", replacing: true });
    expect(rowQuery(typed)).toBe("mle");
    const salted = { ...typed, toTaste: true };
    expect(chosen({ item: "salt", name: "Sůl" })(salted)).toEqual({
      ...salted,
      item: "salt",
      name: "Sůl",
    });
  });

  test("rows are edited and removed through the latest draft and out-of-range indexes are ignored", () => {
    const draft = withNewRow({ name: "Chléb", ingredients: [] });
    expect(draft.ingredients).toEqual([emptyIngredient]);
    const named = withRow({ index: 0, edit: searched("mouka") })(draft);
    expect(named.ingredients[0]?.name).toBe("mouka");
    expect(withRow({ index: 2, edit: searched("x") })(named)).toBe(named);
    expect(withoutRow(2)(named)).toBe(named);
    expect(withoutRow(-1)(named)).toBe(named);
    const two = withRow({ index: 1, edit: searched("sůl") })(withNewRow(named));
    expect(Arr.map(withoutRow(0)(two).ingredients, (row) => row.name)).toEqual(["sůl"]);
    expect(withoutRow(0)(named).ingredients).toEqual([]);
    expect(removeIngredientLabel("")).toBe("Odebrat surovinu");
    expect(removeIngredientLabel("  Brambory  ")).toBe("Odebrat surovinu Brambory");
    expect(nextFocusTarget({ keys: ["0", "1", "2"], index: 0 })).toBe("1");
    expect(nextFocusTarget({ keys: ["0", "1", "2"], index: 1 })).toBe("2");
    expect(nextFocusTarget({ keys: ["0", "1", "2"], index: 2 })).toBe("1");
    expect(nextFocusTarget({ keys: ["0"], index: 0 })).toBe("add");
  });

  test("typing a translated name without selecting it reuses the household item", () => {
    const edits = ok(
      recipeChanges(
        recipeIntent({
          recipe: undefined,
          draft: { name: "Polévka", ingredients: [{ ...emptyIngredient, name: "Сіль" }] },
          catalog: new Map([["salt", "Sůl"]]),
          aliases: new Map([["salt", ["Сіль"]]]),
          id: ids("r"),
        }),
      ),
    );
    const recipe = edits[0];
    if (recipe?.kind !== "recipe") throw new Error("missing recipe");
    expect(recipe.ingredients).toEqual([{ item: "salt", name: "Sůl", amount: null, unit: "" }]);
  });

  test("a typed new ingredient deduplicates across rows and resolves household units", () => {
    const draft: RecipeDraft = {
      name: "Polévka",
      ingredients: [
        { ...emptyIngredient, item: "salt", name: "Sůl", toTaste: true },
        { ...emptyIngredient, name: "Kopr" },
        { ...emptyIngredient, name: "kopr", amount: "2", unit: "SVAZEK" },
      ],
    };
    const sent = ok(
      withNewUnits(["g", "svazek"])(
        recipeChanges(
          recipeIntent({
            recipe: undefined,
            draft,
            catalog: new Map([["salt", "Sůl"]]),
            id: ids("r"),
            units: ["g", "svazek"],
          }),
        ),
      ),
    );
    const recipe = sent[0];
    if (recipe?.kind !== "recipe") throw new Error("missing recipe");
    expect(recipe.ingredients).toEqual([
      { item: "salt", name: "Sůl", amount: null, unit: "", toTaste: true },
      { item: "r-1", name: "Kopr", amount: null, unit: "" },
      { item: "r-1", name: "Kopr", amount: 2, unit: "svazek" },
    ]);
    const home = household();
    home.send("f", recipe);
    expect(home.list().catalog.get("r-1")).toBe("Kopr");
  });

  test("line units new to the household are recorded before the recipe", () => {
    const draft: RecipeDraft = {
      name: "Polévka",
      ingredients: [{ ...emptyIngredient, name: "Kopr", amount: "3", unit: "trs" }],
    };
    const sent = ok(
      withNewUnits(["g"])(
        recipeChanges(recipeIntent({ recipe: undefined, draft, catalog: new Map(), id: ids() })),
      ),
    );
    expect(sent[0]).toEqual({ kind: "unit", unit: "trs" });
  });

  test("a typed name matching an item added by someone else reuses that household item", () => {
    const draft: RecipeDraft = {
      name: "Polévka",
      ingredients: [{ ...emptyIngredient, name: "Kopr", toTaste: true }],
    };
    const saved = Option.getOrThrow(
      ok(
        recipeIntent({
          recipe: undefined,
          draft,
          catalog: new Map([["shared", "KOPR"]]),
          id: ids(),
        }),
      ),
    );
    expect(saved.ingredients).toEqual([
      { item: "shared", name: "KOPR", amount: null, unit: "", toTaste: true },
    ]);
  });

  test("an edit choosing an existing item sends the lines without touching the item", () => {
    const home = household();
    home.send("f", { kind: "add", item: "dill", name: "Kopr", unit: "", amount: null });
    const recipe = saveRecipe(home, "Chléb", [{ name: "Mouka", amount: "500", unit: "g" }]);
    const draft = withIngredient({
      index: 1,
      next: chosen({ item: "dill", name: "Kopr" })(emptyIngredient),
    })(recipeDraft(recipe));
    const edit = Option.getOrThrow(
      ok(recipeIntent({ recipe, draft, catalog: home.list().catalog, id: ids() })),
    );
    expect(edit.ingredients?.[1]).toEqual({ item: "dill", name: "Kopr", amount: null, unit: "" });
  });
});

describe("Ukrainian copy", () => {
  afterEach(() => setLocale("cs"));

  test("ingredient prefixes and infixes use Ukrainian alphabetical order", () => {
    setLocale("uk");
    const names = ["Їжа", "Іриска", "Єнот", "Ґудзик", "Гречка"];
    const catalog = new Map(Arr.map(names, (name) => [name, name] as const));
    const ordered = (query: string) =>
      Arr.map(ingredientSuggestions({ query, catalog }), (i) => i.name);
    expect(ordered("")).toEqual(["Гречка", "Ґудзик", "Єнот", "Іриска", "Їжа"]);
    expect(ordered("а")).toEqual(["Гречка", "Іриска", "Їжа"]);
  });

  test("recipe and kitchen errors name the household's ingredient untranslated", () => {
    setLocale("uk");
    expect(recipeTitle(undefined)).toBe("Новий рецепт");
    expect(removeIngredientLabel("  ")).toBe("Прибрати інгредієнт");
    expect(removeIngredientLabel("Mléko")).toBe("Прибрати інгредієнт Mléko");
    const home = household();
    home.send("f", { kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 1 });
    const recipe = saveRecipe(home, "Mléčná rýže", [{ name: "Mléko", amount: "2", unit: "l" }]);
    expect(recipeTitle(recipe)).toBe("Редагувати рецепт");
    const draft = recipeDraft(recipe);
    expect(
      recipeIntent({ recipe, draft: { ...draft, name: "" }, catalog: new Map(), id: ids() }),
    ).toEqual({ ok: false, error: "Введіть назву страви." });
    const bad = {
      ...draft,
      ingredients: [{ ...emptyIngredient, item: "salt", name: "Sůl", amount: "x" }],
    };
    expect(recipeIntent({ recipe, draft: bad, catalog: new Map(), id: ids() })).toEqual({
      ok: false,
      error: "Кількість для «Sůl» має бути числом.",
    });
    const gone = { ...draft, ingredients: [{ ...emptyIngredient, item: "gone", name: "Sůl" }] };
    expect(recipeIntent({ recipe, draft: gone, catalog: new Map(), id: ids() })).toEqual({
      ok: false,
      error: "Інгредієнта «Sůl» вже немає в домівці. Виберіть його знову.",
    });
    const need = milkOf(kitchenNeeds([{ recipe: recipe.recipe, multiplier: 1 }], home.list()));
    expect(needDetail(need)).toBe("У списку 1 l");
  });
});

test("cookbook uses available space and keeps controls usable with large text", () => {
  expect(cookbookColumns({ width: 300, fontScale: 1 })).toBe(2);
  expect(cookbookColumns({ width: 358, fontScale: 1.5 })).toBe(1);
  expect(cookbookColumns({ width: 630, fontScale: 1 })).toBe(3);
  expect(cookbookColumns({ width: 980, fontScale: 1 })).toBe(5);
});

test("recipe row moves and removals persist by occurrence and leave the catalog intact", () => {
  const home = household();
  const dish = saveRecipe(home, "Test", [
    { name: "Sůl", amount: "1", unit: "g" },
    { name: "Pepř", amount: "", unit: "" },
    { name: "Sůl", amount: "2", unit: "g" },
  ]);
  const saved = () => must(home.list().recipes[0]);
  const first = must(dish.ingredients[0]);
  const pepper = must(dish.ingredients[1]);
  const last = must(dish.ingredients[2]);
  home.send("f", changeIngredients({ from: 0, to: 2 })(dish));
  expect(saved().ingredients).toEqual([pepper, last, first]);
  home.send("f", changeIngredients({ from: 1, to: 0 })(saved()));
  expect(saved().ingredients).toEqual([last, pepper, first]);
  home.send("f", changeIngredients({ from: 0 })(saved()));
  expect(saved().ingredients).toEqual([pepper, first]);
  home.send("f", changeIngredients({ from: 0 })(saved()));
  home.send("f", changeIngredients({ from: 0 })(saved()));
  expect(saved().ingredients).toEqual([]);
  expect(home.list().catalog).toEqual(
    new Map([
      [first.item, "Sůl"],
      [pepper.item, "Pepř"],
    ]),
  );
});

test("repeat lines have distinct keys", () => {
  const line = { name: "Sůl", amount: "", unit: "" };
  const recipe = saveRecipe(household(), "Test", [line, line]);
  const rows = ingredientRows(recipe);
  expect(must(rows[0]).key).not.toBe(must(rows[1]).key);
  expect(must(rows[1]).last).toBe(true);
});

test("rowExtraUnits collects sibling row units while excluding the active row", () => {
  const draft: RecipeDraft = {
    name: "Guláš",
    ingredients: [
      { item: "onion", name: "Cibule", amount: "2", unit: "g", toTaste: false },
      { item: "onion", name: "Cibule", amount: "1", unit: "ks", toTaste: false },
      { item: "onion", name: "Cibule", amount: "", unit: "kg", toTaste: true },
      { item: undefined, name: "Pepř", amount: "", unit: "g", toTaste: false },
      { item: undefined, name: "Kopr", amount: "1", unit: "svazek", toTaste: false },
      { item: undefined, name: "kopr", amount: "2", unit: "lžíce", toTaste: false },
    ],
  };
  expect(rowExtraUnits({ draft, index: 0 })).toEqual(["ks"]);
  expect(rowExtraUnits({ draft, index: 1 })).toEqual(["g"]);
  expect(rowExtraUnits({ draft, index: 3 })).toEqual([]);
  expect(rowExtraUnits({ draft, index: 4 })).toEqual(["lžíce"]);
  expect(rowExtraUnits({ draft, index: 5 })).toEqual(["svazek"]);
  expect(rowExtraUnits({ draft, index: 99 })).toEqual([]);
});
