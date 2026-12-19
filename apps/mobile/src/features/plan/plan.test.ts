import { afterEach, describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { setLocale } from "../../locale";
import type { Intent, Need, Recipe } from "../core";
import { household, ids } from "../operations-fixture";
import {
  amountOf,
  changedNeeds,
  checkAll,
  checkIntent,
  needDetail,
  needGroups,
  needKey,
  proposedTotal,
  reviewIntent,
  shortage,
  shortages,
  toggleKey,
  withAmount,
} from "./kitchen";
import { ingredientSuggestions } from "./new-ingredient";
import { ownerOfTarget, photoOnlyIntent, requestFor } from "./photo-target";
import {
  changeIngredients,
  chosen,
  cookbookColumns,
  dishes,
  emptyIngredient,
  formatMultiplier,
  ingredientRows,
  nextFocusTarget,
  planChange,
  queuedPhotos,
  type RecipeDraft,
  recipeChanges,
  recipeDraft,
  recipeIntent,
  recipeTitle,
  removeIngredientLabel,
  rowExtraUnits,
  rowQuery,
  scaled,
  scaleIntent,
  searched,
  selectIntent,
  withFresh,
  withIngredient,
  withNewRow,
  withNewUnits,
  withoutRow,
  withRow,
} from "./plan";
import { makePlanWriter } from "./plan-writer";
import { chooseAll } from "./recipe-fixture";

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
  const draft = chooseAll({ catalog, id: ids(`${name}-item`) })({
    name,
    ingredients: Arr.map(ingredients, (i) => ({ ...emptyIngredient, ...i })),
  });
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
      Arr.map(
        dishes({ recipes: home.list().recipes, plan: [], query: "bramb" }),
        (d) => d.recipe.name,
      ),
    ).toEqual(["Bramboráky"]);
    expect(dishes({ recipes: home.list().recipes, plan: [], query: "rýže" })).toEqual([]);
  });

  test("saving names chosen items as the household does and never infers one from text", () => {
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
    const typed = kasha([{ ...emptyIngredient, name: " Mléko " }]);
    expect(recipeIntent({ recipe: undefined, draft: typed, catalog, id: ids() })).toEqual({
      ok: false,
      error: "Vyberte „Mléko“ ze seznamu, nebo přidejte novou surovinu.",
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
    const dill = chooseAll({ catalog: home.list().catalog, id: ids("dill") })(more);
    const edited = Option.getOrThrow(
      ok(recipeIntent({ recipe, draft: dill, catalog: home.list().catalog, id: ids("k") })),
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
    home.send("f", selectIntent(ids("b"))(recipe));
    const batch = must(home.list().plan[0]);
    expect(batch.multiplier).toBe(1);
    expect(
      dishes({ recipes: home.list().recipes, plan: home.list().plan, query: "" })[0]?.batches,
    ).toHaveLength(1);
    expect(scaled(0.5)(recipe.ingredients)).toMatchObject([{ amount: 1 }, { amount: null }]);
    expect(formatMultiplier(0.5)).toBe("½×");
    expect(formatMultiplier(1.5)).toBe("1,5×");
    home.send("f", scaleIntent(0)(batch));
    expect(home.list().plan).toEqual([]);
  });
});

describe("kitchen check and changed needs (P5–P7)", () => {
  test("adds 2 l for the recipe to 1 l listed, then halving proposes 2 l and keeps the 1 l", () => {
    const home = household();
    home.send("f", { kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 1 });
    const recipe: Recipe = saveRecipe(home, "Mléčná rýže", [
      { name: "Mléko", amount: "2", unit: "l" },
    ]);
    home.send("f", selectIntent(ids("b"))(recipe));
    const need = milkOf(home.list().kitchen);
    expect(need).toMatchObject({ amount: 2, current: 1, proposed: 3, reviewed: false });
    expect(shortage(need)).toBe("2");
    expect(needDetail(need)).toBe("Na seznamu 1 l");
    expect(amountOf(shortages([need]))(need)).toBe("2");
    expect(amountOf(new Map())(need)).toBe("");
    const typed = withAmount({ need, text: "x" })(shortages([need]));
    expect(checkAll(typed)([need]).ok).toBe(false);
    expect(checkAll(shortages([need]))([need])).toEqual({
      ok: true,
      value: [ok(checkIntent("2")(need))],
    });
    home.send("f", ok(checkIntent(shortage(need))(need)));
    expect(home.list().rows[0]?.amount).toBe(3);
    expect(changedNeeds(home.list().kitchen)).toEqual([]);
    home.send("f", scaleIntent(0.5)(must(home.list().plan[0])));
    const changed = must(changedNeeds(home.list().kitchen)[0]);
    expect(changed).toMatchObject({ amount: 1, current: 3, share: 2, proposed: 2 });
    expect(home.list().rows[0]?.amount).toBe(3);
    expect(proposedTotal(changed)).toBe("2");
    home.send("f", ok(reviewIntent(proposedTotal(changed))(changed)));
    expect(home.list().rows[0]?.amount).toBe(2);
    expect(changedNeeds(home.list().kitchen)).toEqual([]);
  });

  test("groups exact conversions by item, keeps counts apart and confirms a smaller shortfall", () => {
    const home = household();
    const borsc = saveRecipe(home, "Boršč", [{ name: "Brambory", amount: "500", unit: "g" }]);
    const varenyky = saveRecipe(home, "Varenyky", [
      { name: "Brambory", amount: "1", unit: "kg" },
      { name: "Brambory", amount: "3", unit: "ks" },
      { name: "Kopr", amount: "", unit: "" },
    ]);
    home.send("f", selectIntent(ids("b"))(borsc));
    home.send("f", selectIntent(ids("c"))(varenyky));
    const groups = needGroups(home.list().kitchen);
    const potatoes = must(
      Arr.findFirst(groups, (g) => g.name === "Brambory").pipe(Option.getOrUndefined),
    );
    expect(Arr.map(potatoes.needs, (n) => [n.amount, n.unit])).toEqual([
      [1.5, "kg"],
      [3, "ks"],
    ]);
    const dill = must(
      Arr.findFirst(home.list().kitchen, (n) => n.name === "Kopr").pipe(Option.getOrUndefined),
    );
    expect(shortage(dill)).toBe("");
    expect(needDetail(dill)).toBe("");
    const picked = toggleKey(needKey(dill))(new Set());
    expect([...picked]).toEqual([needKey(dill)]);
    expect([...toggleKey(needKey(dill))(picked)]).toEqual([]);
    const intents: Intent[] = [
      ok(checkIntent("1")(must(potatoes.needs[0]))),
      ok(checkIntent("")(dill)),
    ];
    for (const intent of intents) home.send("f", intent);
    expect(Arr.map(home.list().rows, (r) => [r.name, r.amount, r.unit])).toEqual([
      ["Brambory", 1, "kg"],
      ["Kopr", null, ""],
    ]);
    expect(checkIntent("x")(must(potatoes.needs[0])).ok).toBe(false);
    expect(reviewIntent("x")(must(potatoes.needs[0])).ok).toBe(false);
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
      draft: chooseAll({ catalog: new Map(), id: ids("i") })({ ...named, name: "Lívance" }),
      catalog: new Map(),
      id: ids("r"),
    });
    const sent = recipeChanges(created);
    expect(sent.ok && sent.value).toHaveLength(1);
  });
});

describe("choosing and creating ingredients", () => {
  const photo = { bytes: new Uint8Array([1]), type: "image/jpeg" };
  const kopr = { item: "new-1", name: "Kopr", photo, packs: [{ amount: 1, unit: "svazek" }] };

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

  test("a created item is chosen on its row and staged only in the draft", () => {
    const draft = {
      name: "Polévka",
      ingredients: [{ ...emptyIngredient, name: "kopr", amount: "1", unit: "svazek" }],
    };
    const staged = withFresh({ index: 0, fresh: kopr })(draft);
    expect(staged.ingredients[0]).toEqual({
      ...emptyIngredient,
      item: "new-1",
      name: "Kopr",
      amount: "1",
      unit: "svazek",
    });
    expect(staged.fresh).toEqual([kopr]);
    expect(withFresh({ index: 4, fresh: kopr })(draft)).toBe(draft);
  });

  test("a created item's photo and packs ride on its first line and units are recorded", () => {
    const draft = withFresh({ index: 1, fresh: kopr })({
      name: "Polévka",
      ingredients: [
        { ...emptyIngredient, item: "salt", name: "Sůl", toTaste: true },
        { ...emptyIngredient, name: "Kopr" },
        { ...emptyIngredient, item: "new-1", name: "Kopr", amount: "2", unit: "SVAZEK" },
      ],
    });
    expect(queuedPhotos(draft)).toEqual([{ item: "new-1", photo }]);
    const sent = ok(
      withNewUnits(["g", "svazek"])(
        recipeChanges(
          recipeIntent({
            recipe: undefined,
            draft,
            catalog: new Map([["salt", "Sůl"]]),
            id: ids("r"),
            photos: new Map([["new-1", "p"]]),
            units: ["g", "svazek"],
          }),
        ),
      ),
    );
    const recipe = sent[0];
    if (recipe?.kind !== "recipe") throw new Error("missing recipe");
    expect(recipe.ingredients).toEqual([
      { item: "salt", name: "Sůl", amount: null, unit: "", toTaste: true },
      {
        item: "new-1",
        name: "Kopr",
        amount: null,
        unit: "",
        itemPhoto: "p",
        commonPacks: [{ amount: 1, unit: "svazek" }],
      },
      { item: "new-1", name: "Kopr", amount: 2, unit: "svazek" },
    ]);
    const home = household();
    home.send("f", recipe);
    expect(home.list().itemPhotos.get("new-1")).toBe("p");
    expect(home.list().catalog.get("new-1")).toBe("Kopr");
  });

  test("pack units new to the household are recorded before the recipe", () => {
    const draft = withFresh({
      index: 0,
      fresh: { ...kopr, photo: undefined, packs: [{ amount: 3, unit: "trs" }] },
    })({ name: "Polévka", ingredients: [{ ...emptyIngredient, name: "Kopr" }] });
    const sent = ok(
      withNewUnits(["g"])(
        recipeChanges(recipeIntent({ recipe: undefined, draft, catalog: new Map(), id: ids() })),
      ),
    );
    expect(sent[0]).toEqual({ kind: "unit", unit: "trs" });
  });

  test("an item added by someone else while editing must be selected before saving", () => {
    const draft = withFresh({ index: 0, fresh: kopr })({
      name: "Polévka",
      ingredients: [{ ...emptyIngredient, toTaste: true }],
    });
    const input = { recipe: undefined, catalog: new Map([["shared", "KOPR"]]), id: ids() };
    expect(recipeIntent({ ...input, draft }).ok).toBe(false);
    const next = { ...emptyIngredient, item: "shared", name: "KOPR", toTaste: true };
    const resolved = withIngredient({ index: 0, next })(draft);
    expect(queuedPhotos(resolved)).toEqual([]);
    expect(recipeIntent({ ...input, draft: resolved }).ok).toBe(true);
  });

  test("abandoned created items never reach the household or queue a photo", () => {
    const draft = withFresh({ index: 0, fresh: kopr })({
      name: "Polévka",
      ingredients: [{ ...emptyIngredient, name: "Kopr" }],
    });
    const retyped = withIngredient({ index: 0, next: searched("Petržel")(emptyIngredient) })(draft);
    expect(queuedPhotos(retyped)).toEqual([]);
    const blanked = withIngredient({ index: 0, next: emptyIngredient })(draft);
    expect(queuedPhotos(blanked)).toEqual([]);
    expect(
      ok(recipeIntent({ recipe: undefined, draft: blanked, catalog: new Map(), id: ids() })),
    ).toMatchObject(Option.some({ ingredients: [] }));
    const removed = withoutRow(0)(draft);
    expect(queuedPhotos(removed)).toEqual([]);
    expect(
      ok(recipeIntent({ recipe: undefined, draft: removed, catalog: new Map(), id: ids() })),
    ).toMatchObject(Option.some({ ingredients: [] }));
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
      Arr.map(ingredientSuggestions({ query, catalog, fresh: [] }).matches, (i) => i.name);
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
    const typed = { ...draft, ingredients: [{ ...emptyIngredient, name: "Sůl" }] };
    expect(recipeIntent({ recipe, draft: typed, catalog: new Map(), id: ids() })).toEqual({
      ok: false,
      error: "Виберіть «Sůl» зі списку або додайте новий інгредієнт.",
    });
    home.send("f", selectIntent(ids("b"))(recipe));
    const need = milkOf(home.list().kitchen);
    expect(needDetail(need)).toBe("У списку 1 l");
    expect(checkIntent("x")(need)).toEqual({
      ok: false,
      error: "Кількість для «Mléko» має бути числом.",
    });
    expect(reviewIntent("x")(need).ok).toBe(false);
  });
});

test("rapid adds resize one batch, including half sizes and removal", () => {
  const home = household();
  const recipe = saveRecipe(home, "Salát", [{ name: "Mrkev", amount: "100", unit: "g" }]);
  saveRecipe(home, "Polévka", []);
  const id = ids("plan");
  const more = planChange({ recipe: recipe.recipe, quantity: "more" });
  for (const multiplier of [1, 2, 3]) {
    home.send("f", must(more(home.list().plan, id)));
    expect(home.list().plan).toMatchObject([{ multiplier }]);
    expect(home.list().kitchen[0]?.amount).toBe(100 * multiplier);
  }
  expect(more(home.list().plan, id)).toBeUndefined();
  const batch = must(home.list().plan[0]);
  const change = (quantity: "more" | "less" | number) =>
    planChange({ ...batch, quantity })(home.list().plan, id);
  const selected = () => dishes({ ...home.list(), query: "", plannedOnly: true });
  expect(Arr.map(selected(), (d) => d.recipe.name)).toEqual(["Salát"]);
  for (const [quantity, expected] of [
    ["less", 2],
    [0.5, 0.5],
    ["more", 1],
  ] as const) {
    home.send("f", must(change(quantity)));
    expect(home.list().plan).toMatchObject([{ batch: batch.batch, multiplier: expected }]);
  }
  home.send("f", must(change("less")));
  expect(selected()).toEqual([]);
  expect(change("more")).toBeUndefined();
});

test("separate existing batches remain independently editable", () => {
  const home = household();
  const recipe = saveRecipe(home, "Salát", []);
  const id = ids("b");
  for (const actor of ["f", "s"]) home.send(actor, selectIntent(id)(recipe));
  const [first, second] = home.list().plan;
  const intent = planChange({ ...must(second), quantity: 2 })(home.list().plan, id);
  home.send("f", must(intent));
  expect(home.list().plan).toEqual([must(first), { ...must(second), multiplier: 2 }]);
});

test("concurrent taps wait for the preceding local plan write", async () => {
  const home = household();
  const recipe = saveRecipe(home, "Salát", []);
  let membership = "f";
  const write = makePlanWriter({
    snapshot: () => ({ client: { membership, operations: home.operations } }),
    send: (intent) =>
      Effect.gen(function* () {
        yield* Effect.yieldNow;
        home.send(membership, intent);
      }),
  });
  const more = () => write({ recipe: recipe.recipe, quantity: "more" });
  await Effect.runPromise(Effect.all([more(), more(), more()], { concurrency: "unbounded" }));
  expect(home.list().plan).toMatchObject([{ multiplier: 3 }]);
  const stale = write({ recipe: recipe.recipe, quantity: "less" });
  membership = "s";
  await Effect.runPromise(stale);
  expect(home.list().plan).toMatchObject([{ multiplier: 3 }]);
});

test("cookbook uses available space and keeps controls usable with large text", () => {
  expect(cookbookColumns({ width: 300, fontScale: 1 })).toBe(2);
  expect(cookbookColumns({ width: 358, fontScale: 1.5 })).toBe(1);
  expect(cookbookColumns({ width: 630, fontScale: 1 })).toBe(3);
  expect(cookbookColumns({ width: 980, fontScale: 1 })).toBe(5);
});

test("holding a photo targets just the dish or shared item and preserves shopping quantities", () => {
  const home = household();
  const recipe = saveRecipe(home, "Salát", [{ name: "Mrkev", amount: "2", unit: "ks" }]);
  const carrot = must(recipe.ingredients[0]);
  home.send("f", { kind: "add", item: carrot.item, name: carrot.name, amount: 3, unit: "ks" });
  const before = home.list().rows;
  expect(requestFor("f")({ recipe })).toEqual({
    ok: true,
    value: { membership: "f", name: "Salát", ingredients: ["Mrkev"] },
  });
  expect(requestFor("f")(carrot)).toEqual({
    ok: true,
    value: { membership: "f", subject: "ingredient", name: "Mrkev", ingredients: [] },
  });
  home.send(
    "f",
    must(
      photoOnlyIntent({
        owner: ownerOfTarget({ recipe }),
        id: "dish",
        operations: home.operations,
      }),
    ),
  );
  home.send(
    "f",
    must(
      photoOnlyIntent({ owner: ownerOfTarget(carrot), id: "carrot", operations: home.operations }),
    ),
  );
  expect(home.list().recipes[0]).toMatchObject({ photo: "dish", ingredients: recipe.ingredients });
  expect(home.list().itemPhotos.get(carrot.item)).toBe("carrot");
  expect(home.list().rows).toEqual(before);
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

test("rowExtraUnits collects staged packs and sibling row units while excluding the active row", () => {
  const draft: RecipeDraft = {
    name: "Guláš",
    ingredients: [
      { item: "fresh-1", name: "Cibule", amount: "2", unit: "g", toTaste: false },
      { item: "fresh-1", name: "Cibule", amount: "1", unit: "ks", toTaste: false },
      { item: "fresh-1", name: "Cibule", amount: "", unit: "kg", toTaste: true },
      { item: undefined, name: "Pepř", amount: "", unit: "g", toTaste: false },
    ],
    fresh: [
      { item: "fresh-1", name: "Cibule", photo: undefined, packs: [{ amount: 500, unit: "g" }] },
    ],
  };
  expect(rowExtraUnits({ draft, index: 0 })).toEqual(["g", "ks"]);
  expect(rowExtraUnits({ draft, index: 1 })).toEqual(["g", "g"]);
  expect(rowExtraUnits({ draft, index: 3 })).toEqual([]);
  expect(rowExtraUnits({ draft, index: 99 })).toEqual([]);
});
