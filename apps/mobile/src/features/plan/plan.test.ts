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
import { attach, requestFor } from "./photo-target";
import {
  changeIngredients,
  cookbookColumns,
  dishes,
  emptyIngredient,
  formatMultiplier,
  ingredientOptions,
  ingredientRows,
  planChange,
  queuedPhotos,
  recipeChanges,
  recipeDraft,
  recipeIntent,
  recipeTitle,
  renamed as renamedLine,
  scaled,
  scaleIntent,
  selectIntent,
  withIngredient,
  withItemPhoto,
} from "./plan";
import { makePlanWriter } from "./plan-writer";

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
  const draft = {
    name,
    ingredients: Arr.map(ingredients, (i) => ({ ...emptyIngredient, ...i })),
  };
  const intent = ok(
    recipeIntent({ recipe: undefined, draft, catalog: home.list().catalog, id: ids(name) }),
  );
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

  test("lookup offers household names and keeps exact matches ahead of partial results", () => {
    const catalog = new Map<string, string>(
      Arr.map(Arr.range(1, 6), (n) => [String(n), `Mléko ${n}`] as const),
    );
    catalog.set("milk", "Mléko");
    expect(ingredientOptions(" ")(catalog).choices).toHaveLength(5);
    expect(ingredientOptions(" ")(catalog).create).toBeUndefined();
    const exact = ingredientOptions(" MLEKO ")(catalog);
    expect(exact.choices[0]).toEqual({ item: "milk", name: "Mléko" });
    expect(exact.create).toBeUndefined();
    expect(ingredientOptions("eko 2")(catalog).choices).toEqual([{ item: "2", name: "Mléko 2" }]);
    expect(ingredientOptions(" Sůl ")(catalog)).toEqual({ choices: [], create: "Sůl" });
  });

  test("saving respects the chosen ID, canonical spelling and new items shared by draft rows", () => {
    const catalog = new Map([
      ["a", "Mléko"],
      ["b", "Mléko"],
    ]);
    const ingredients = [
      { ...emptyIngredient, item: "b", name: "Mléko", amount: "2", unit: "l" },
      { ...emptyIngredient, name: "mleko" },
      { ...emptyIngredient, name: "Sůl" },
      { ...emptyIngredient, name: "sul", amount: "2", unit: "g" },
    ];
    const draft = { name: "Kaše", ingredients };
    const saved = Option.getOrThrow(
      ok(recipeIntent({ recipe: undefined, draft, catalog, id: ids() })),
    );
    const lines = must(saved.ingredients);
    expect(lines[0]).toEqual({ item: "b", name: "Mléko", amount: 2, unit: "l" });
    expect(lines[1]).toMatchObject({ item: "a", name: "Mléko" });
    expect(lines[3]).toMatchObject({ item: must(lines[2]).item, name: "Sůl" });
    expect(catalog.size).toBe(2);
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
    const bad = { ...draft, ingredients: [{ ...emptyIngredient, name: "Sůl", amount: "hodně" }] };
    expect(recipeIntent({ recipe, draft: bad, catalog: new Map(), id: ids() }).ok).toBe(false);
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
      draft: { ...named, name: "Lívance" },
      catalog: new Map(),
      id: ids("r"),
    });
    const sent = recipeChanges(created);
    expect(sent.ok && sent.value).toHaveLength(1);
  });
});

describe("ingredient photos", () => {
  const photo = { bytes: new Uint8Array([1]), type: "image/jpeg" };

  test("a photo-only edit saves every line and names the photo only on its own line", () => {
    const home = household();
    const recipe = saveRecipe(home, "Chléb", [
      { name: "Mouka", amount: "500", unit: "g" },
      { name: "Voda", amount: "", unit: "" },
    ]);
    const draft = recipeDraft(recipe);
    expect(queuedPhotos(draft)).toEqual([]);
    const pictured = withItemPhoto({ index: 1, name: "Voda", photo })(draft);
    expect(queuedPhotos(pictured)).toEqual([1]);
    const catalog = home.list().catalog;
    const edit = Option.getOrThrow(
      ok(
        recipeIntent({ recipe, draft: pictured, catalog, id: ids(), photos: new Map([[1, "p"]]) }),
      ),
    );
    expect(edit.name).toBeUndefined();
    expect(edit.ingredients).toEqual([
      { item: must(recipe.ingredients[0]).item, name: "Mouka", amount: 500, unit: "g" },
      {
        item: must(recipe.ingredients[1]).item,
        name: "Voda",
        amount: null,
        unit: "",
        itemPhoto: "p",
      },
    ]);
    home.send("f", edit);
    expect(home.list().itemPhotos.get(must(recipe.ingredients[1]).item)).toBe("p");
  });

  test("a new recipe line carries its photo to the item it creates", () => {
    const draft = {
      name: "Polévka",
      ingredients: [{ ...emptyIngredient, name: "Kopr", photo }],
    };
    const created = Option.getOrThrow(
      ok(
        recipeIntent({
          recipe: undefined,
          draft,
          catalog: new Map(),
          id: ids("n"),
          photos: new Map([[0, "p"]]),
        }),
      ),
    );
    expect(created.ingredients).toMatchObject([{ name: "Kopr", itemPhoto: "p" }]);
  });

  test("renaming drops a chosen photo and a late photo never lands on a renamed line", () => {
    const line = { ...emptyIngredient, item: "flour", name: "Mouka", photo };
    expect(renamedLine({ name: "Mouka", item: "flour" })(line).photo).toBe(photo);
    expect(renamedLine({ name: " mouka ", item: undefined })(line).photo).toBe(photo);
    expect(renamedLine({ name: "Cukr", item: undefined })(line)).toMatchObject({
      name: "Cukr",
      item: undefined,
      photo: undefined,
    });
    expect(renamedLine({ name: "Mouka", item: "other" })(line).photo).toBeUndefined();
    const draft = { name: "Chléb", ingredients: [{ ...emptyIngredient, name: "Cukr" }] };
    expect(withItemPhoto({ index: 0, name: "Mouka", photo })(draft)).toBe(draft);
    expect(withItemPhoto({ index: 3, name: "Cukr", photo })(draft)).toBe(draft);
    expect(withItemPhoto({ index: 0, name: "Cukr", photo })(draft).ingredients[0]?.photo).toBe(
      photo,
    );
  });

  test("blank lines never queue a photo", () => {
    const draft = { name: "Chléb", ingredients: [{ ...emptyIngredient, name: "  ", photo }] };
    expect(queuedPhotos(draft)).toEqual([]);
  });
});

describe("Ukrainian copy", () => {
  afterEach(() => setLocale("cs"));

  test("ingredient prefixes and infixes use Ukrainian alphabetical order", () => {
    setLocale("uk");
    const names = ["Їжа", "Іриска", "Єнот", "Ґудзик", "Гречка"];
    const catalog = new Map(Arr.map(names, (name) => [name, name] as const));
    const ordered = (text: string) =>
      Arr.map(ingredientOptions(text)(catalog).choices, (i) => i.name);
    expect(ordered("")).toEqual(["Гречка", "Ґудзик", "Єнот", "Іриска", "Їжа"]);
    expect(ordered("а")).toEqual(["Гречка", "Іриска", "Їжа"]);
  });

  test("recipe and kitchen errors name the household's ingredient untranslated", () => {
    setLocale("uk");
    expect(recipeTitle(undefined)).toBe("Новий рецепт");
    const home = household();
    home.send("f", { kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 1 });
    const recipe = saveRecipe(home, "Mléčná rýže", [{ name: "Mléko", amount: "2", unit: "l" }]);
    expect(recipeTitle(recipe)).toBe("Редагувати рецепт");
    const draft = recipeDraft(recipe);
    expect(
      recipeIntent({ recipe, draft: { ...draft, name: "" }, catalog: new Map(), id: ids() }),
    ).toEqual({ ok: false, error: "Введіть назву страви." });
    const bad = { ...draft, ingredients: [{ ...emptyIngredient, name: "Sůl", amount: "x" }] };
    expect(recipeIntent({ recipe, draft: bad, catalog: new Map(), id: ids() })).toEqual({
      ok: false,
      error: "Кількість для «Sůl» має бути числом.",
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
  home.send("f", attach("dish")({ recipe }));
  home.send("f", attach("carrot")(carrot));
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
