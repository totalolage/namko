import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { createAutosave } from "../autosave";
import type { Intent, Recipe } from "../core";
import { household, ids } from "../operations-fixture";
import type { Photo } from "./photo";
import { makePhotoPersister, ownerOfTarget } from "./photo-target";
import {
  emptyIngredient,
  type RecipeDraft,
  recipeDraft,
  recipeIntent,
  searched,
  withoutRow,
  withRow,
} from "./plan";
import {
  bindPersistedItems,
  makeRecipeAutosaver,
  recipeBaseline,
  recipeEditPlan,
} from "./recipe-autosave";

const photoA: Photo = { bytes: new Uint8Array([1, 2]), type: "image/jpeg" };
const photoB: Photo = { bytes: new Uint8Array([3, 4]), type: "image/png" };

const must = <A>(value: A | undefined): A => {
  if (value === undefined) throw new Error("missing value");
  return value;
};

function createRecipe(
  home: ReturnType<typeof household>,
  name: string,
  ingredients: readonly {
    readonly name: string;
    readonly amount: string;
    readonly unit: string;
    readonly toTaste?: boolean;
  }[],
): Recipe {
  const result = recipeIntent({
    recipe: undefined,
    draft: {
      name,
      ingredients: Arr.map(ingredients, (line) => ({ ...emptyIngredient, ...line })),
    },
    catalog: home.list().catalog,
    id: ids("r"),
  });
  if (!result.ok) throw new Error(result.error);
  home.send("f", Option.getOrThrow(result.value));
  return must(home.list().recipes.at(-1));
}

function makeHarness(initial: Recipe, home: ReturnType<typeof household>) {
  let membership = "f";
  let draft: RecipeDraft = recipeDraft(initial);
  let failRecord = false;
  const nextId = ids("item");
  const nextPhoto = ids("photo");
  const recorded: Intent[] = [];
  const queued: Photo[] = [];
  const remembered: Array<{ readonly id: string; readonly photo: Photo }> = [];

  const save = makeRecipeAutosaver({
    membership,
    recipeId: initial.recipe,
    initialBaseline: recipeBaseline(initial),
    draft: () => draft,
    id: nextId,
    snapshot: () => ({ client: { membership, operations: home.operations } }),
    record: (intent) =>
      Effect.suspend(() => {
        if (failRecord) return Effect.fail("write-failed");
        recorded.push(intent);
        home.send(membership, intent);
        return Effect.void;
      }),
    onItemsPersisted: (bind) => {
      draft = bind(draft);
    },
  });

  const persistPhoto = makePhotoPersister({
    snapshot: () => ({ client: { membership, operations: home.operations } }),
    photo: (photo) =>
      Effect.suspend(() => {
        queued.push(photo);
        return Effect.succeed(nextPhoto());
      }),
    record: (intent) =>
      Effect.sync(() => {
        recorded.push(intent);
        home.send(membership, intent);
      }),
    remember: (id, photo) => {
      remembered.push({ id, photo });
    },
  });

  return {
    get draft() {
      return draft;
    },
    setDraft: (next: RecipeDraft) => {
      draft = next;
    },
    setMembership: (next: string) => {
      membership = next;
    },
    setFailRecord: (value: boolean) => {
      failRecord = value;
    },
    save: () => Effect.runPromise(save),
    saveEffect: save,
    persistPhoto,
    recorded,
    queued,
    remembered,
    recipe: () =>
      must(
        Arr.findFirst(home.list().recipes, (r) => r.recipe === initial.recipe).pipe(
          Option.getOrUndefined,
        ),
      ),
  };
}

describe("recipe autosave", () => {
  test("saves name, ingredients, new units and to-taste edits and skips unchanged drafts", async () => {
    const home = household();
    const initial = createRecipe(home, "Boršč", [{ name: "Brambory", amount: "500", unit: "g" }]);
    const h = makeHarness(initial, home);

    // Unchanged draft produces noop.
    expect(await h.save()).toEqual({ kind: "noop" });
    expect(h.recorded).toEqual([]);

    // Adding a blank ingredient row produces noop.
    h.setDraft({ ...h.draft, ingredients: [...h.draft.ingredients, emptyIngredient] });
    expect(await h.save()).toEqual({ kind: "noop" });
    expect(h.recorded).toEqual([]);

    // Rename + new ingredient with new unit + to-taste.
    h.setDraft({
      name: "Boršč babičky",
      ingredients: [
        must(h.draft.ingredients[0]),
        { ...emptyIngredient, name: "Řepa", amount: "2", unit: "hrnek" },
        { ...emptyIngredient, name: "Sůl", amount: "x", toTaste: true },
      ],
    });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(Arr.map(h.recorded, (i) => i.kind)).toEqual(["unit", "recipe"]);
    expect(h.recipe().name).toBe("Boršč babičky");
    expect(h.recipe().ingredients).toMatchObject([
      { name: "Brambory", amount: 500, unit: "g" },
      { name: "Řepa", amount: 2, unit: "hrnek" },
      { name: "Sůl", amount: null, unit: "", toTaste: true },
    ]);

    // Subsequent save with no further edits is a noop (no duplicate save or unit op).
    expect(await h.save()).toEqual({ kind: "noop" });
    expect(h.recorded).toHaveLength(2);

    // Editing the newly added ingredient's amount reuses its catalog ID instead of creating a duplicate.
    const beetId = must(h.recipe().ingredients[1]).item;
    h.setDraft({
      ...h.draft,
      ingredients: Arr.map(h.draft.ingredients, (line, idx) =>
        idx === 1 ? { ...line, amount: "3" } : line,
      ),
    });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(must(h.recipe().ingredients[1])).toMatchObject({
      item: beetId,
      amount: 3,
      unit: "hrnek",
    });
    expect(Arr.filter(h.recorded, (i) => i.kind === "unit")).toHaveLength(1);
  });

  test("clearing an ingredient search preserves the selected row on close, while explicit removal deletes it", async () => {
    const home = household();
    const initial = createRecipe(home, "Polévka", [
      { name: "Mrkev", amount: "2", unit: "ks" },
      { name: "Cibule", amount: "1", unit: "ks" },
    ]);
    const h = makeHarness(initial, home);
    const line = must(h.draft.ingredients[0]);
    h.setDraft({
      ...h.draft,
      ingredients: [searched("")(searched("M")(line)), must(h.draft.ingredients[1])],
    });
    expect((await h.save()).kind).toBe("invalid");
    expect(h.recorded).toEqual([]);
    expect(h.recipe().ingredients).toEqual(initial.ingredients);

    // Explicitly removing the row clears the invalid replacement and persists the remaining line.
    h.setDraft(withoutRow(0)(h.draft));
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(Arr.map(h.recipe().ingredients, (i) => i.name)).toEqual(["Cibule"]);

    // Removing the last row leaves an empty ingredient list while keeping the household catalog.
    h.setDraft(withoutRow(0)(h.draft));
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(h.recipe().ingredients).toEqual([]);
    expect([...home.list().catalog.values()]).toEqual(["Mrkev", "Cibule"]);
  });

  test("invalid intermediate input keeps last valid recipe and saves once fixed", async () => {
    const home = household();
    const initial = createRecipe(home, "Polévka", [{ name: "Mrkev", amount: "2", unit: "ks" }]);
    const h = makeHarness(initial, home);

    // Blank dish name.
    h.setDraft({ ...h.draft, name: "   " });
    const blankName = await h.save();
    expect(blankName.kind).toBe("invalid");
    expect(h.recipe().name).toBe("Polévka");
    expect(h.recorded).toEqual([]);

    // Invalid amount on a named ingredient.
    h.setDraft({
      name: "Zeleninová polévka",
      ingredients: [{ ...must(h.draft.ingredients[0]), amount: "hodně" }],
    });
    const badAmount = await h.save();
    expect(badAmount.kind).toBe("invalid");
    expect(h.recipe().name).toBe("Zeleninová polévka");
    expect(h.recipe().ingredients[0]?.amount).toBe(2);

    // Fixing the amount saves the remaining edit.
    h.setDraft({
      name: "Zeleninová polévka",
      ingredients: [{ ...must(h.draft.ingredients[0]), amount: "4" }],
    });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(h.recipe().name).toBe("Zeleninová polévka");
    expect(h.recipe().ingredients[0]?.amount).toBe(4);
  });

  test("preserves immediate cover and existing item photos without duplicates or conflicts", async () => {
    const home = household();
    const initial = createRecipe(home, "Salát", [{ name: "Mrkev", amount: "2", unit: "ks" }]);
    const carrot = must(initial.ingredients[0]);
    const h = makeHarness(initial, home);

    // Immediate cover photo persists on its own.
    expect(
      await Effect.runPromise(
        h.persistPhoto({
          membership: "f",
          owner: ownerOfTarget({ recipe: initial }),
          photo: photoA,
        }),
      ),
    ).toBe(true);
    // Immediate existing item photo persists on its own.
    expect(
      await Effect.runPromise(
        h.persistPhoto({ membership: "f", owner: { item: carrot.item }, photo: photoB }),
      ),
    ).toBe(true);

    // No text/ingredient edits -> autosave does nothing.
    expect(await h.save()).toEqual({ kind: "noop" });
    expect(h.recorded).toHaveLength(2);

    // Later text edit advances cleanly on top of the cover photo without re-sending photo.
    h.setDraft({ ...h.draft, name: "Mrkvový salát" });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(home.list().conflicts).toEqual([]);
    expect(h.recipe()).toMatchObject({ name: "Mrkvový salát", photo: "photo-1" });
    expect(home.list().itemPhotos.get(carrot.item)).toBe("photo-2");
    const last = h.recorded.at(-1);
    expect(last?.kind === "recipe" && last.photo).toBeUndefined();
  });

  test("binds newly created household item ids back onto matching draft rows once persisted", async () => {
    const home = household();
    const initial = createRecipe(home, "Koprovka", []);
    const h = makeHarness(initial, home);

    // A blank dish name still allows valid typed ingredients to save.
    h.setDraft({ name: " ", ingredients: [{ ...emptyIngredient, name: "Kopr" }] });
    expect((await h.save()).kind).toBe("invalid");
    const dillId = must(h.recipe().ingredients[0]).item;
    expect(h.draft.ingredients[0]?.item).toBe(dillId);

    // Fixing the name does not mint a duplicate item.
    h.setDraft({ ...h.draft, name: "Koprová omáčka" });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(h.recipe().ingredients[0]?.item).toBe(dillId);

    // Flushing again is a noop.
    expect(await h.save()).toEqual({ kind: "noop" });

    // bindPersistedItems skips rows whose typed name already moved on.
    const edited = bindPersistedItems({
      submitted: { name: "Koprovka", ingredients: [{ ...emptyIngredient, name: "Kopr" }] },
      saved: [{ item: "dill", name: "Kopr", amount: null, unit: "" }],
    })({
      name: "Koprová omáčka",
      ingredients: [{ ...emptyIngredient, name: "Petržel" }],
    });
    expect(edited.ingredients[0]?.item).toBeUndefined();
  });

  test("binding a translated name preserves edits made during the save", () => {
    const row = { ...emptyIngredient, nameEdit: {}, name: "Сіль", amount: "1", unit: "g" };
    const bind = bindPersistedItems({
      submitted: { name: "Polévka", ingredients: [row, row] },
      saved: [
        { item: "salt", name: "Sůl", amount: 1, unit: "g" },
        { item: "salt", name: "Sůl", amount: 1, unit: "g" },
      ],
    });
    const updated = bind({
      name: "Vývar",
      ingredients: [
        { ...row, amount: "2" },
        { ...row, item: "other" },
      ],
    });
    expect(updated).toEqual({
      name: "Vývar",
      ingredients: [
        { ...row, item: "salt", amount: "2" },
        { ...row, item: "other" },
      ],
    });
  });

  test("a typed row keeps its saved identity across removal and quantity edits", () => {
    const draft = withRow({ index: 1, edit: searched("Petržel") })({
      name: "Polévka",
      ingredients: [{ ...emptyIngredient, name: "Sůl" }, emptyIngredient],
    });
    const bind = bindPersistedItems({
      submitted: draft,
      saved: [
        { item: "salt", name: "Sůl", amount: null, unit: "" },
        { item: "parsley", name: "Petržel", amount: null, unit: "" },
      ],
    });
    const shifted = withoutRow(0)(draft);
    const changed = withRow({ index: 0, edit: (row) => ({ ...row, amount: "2" }) })(shifted);
    expect(bind(changed).ingredients[0]).toMatchObject({ item: "parsley", amount: "2" });
    const renamed = withRow({ index: 0, edit: searched("Kopr") })(shifted);
    expect(bind(renamed).ingredients[0]?.item).toBeUndefined();
  });

  test("amount edits preserve distinct household ids for same-named rows", async () => {
    const home = household();
    for (const item of ["first", "second"])
      home.send("f", { kind: "add", item, name: "Mrkev", amount: null, unit: "" });
    const h = makeHarness(createRecipe(home, "Polévka", []), home);
    const carrot = { ...emptyIngredient, name: "Mrkev", amount: "1", unit: "ks" };
    h.setDraft({
      ...h.draft,
      ingredients: [emptyIngredient, carrot, { ...carrot, item: "second" }],
    });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(Arr.map(h.recipe().ingredients, (row) => row.item)).toEqual(["first", "second"]);
    h.setDraft({
      ...h.draft,
      ingredients: Arr.map(h.draft.ingredients, (row, i) =>
        i === 1 ? { ...row, amount: "2" } : row,
      ),
    });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(Arr.map(h.recipe().ingredients, (row) => row.item)).toEqual(["first", "second"]);
    expect(h.recipe().ingredients[0]?.amount).toBe(2);
  });

  test("preserves concurrent unrelated edits across sequential autosaves", async () => {
    const home = household();
    const initial = createRecipe(home, "Boršč", [{ name: "Brambory", amount: "500", unit: "g" }]);
    const h = makeHarness(initial, home);

    // Another phone adds an ingredient concurrently.
    home.send("o", {
      kind: "recipe",
      recipe: initial.recipe,
      base: initial.base,
      ingredients: [...initial.ingredients, { item: "beet", name: "Řepa", amount: 2, unit: "ks" }],
    });
    expect(h.recipe().ingredients).toHaveLength(2);

    // This phone edits ONLY the name twice -> must preserve the remote ingredient both times.
    h.setDraft({ ...h.draft, name: "Boršč 1" });
    expect(await h.save()).toEqual({ kind: "saved" });
    h.setDraft({ ...h.draft, name: "Boršč 2" });
    expect(await h.save()).toEqual({ kind: "saved" });

    expect(home.list().conflicts).toEqual([]);
    expect(h.recipe().name).toBe("Boršč 2");
    expect(Arr.map(h.recipe().ingredients, (i) => i.name)).toEqual(["Brambory", "Řepa"]);

    // Now test the symmetric direction: remote phone renames while local phone edits ingredients.
    const home2 = household();
    const initial2 = createRecipe(home2, "Guláš", [{ name: "Cibule", amount: "2", unit: "ks" }]);
    const h2 = makeHarness(initial2, home2);

    home2.send("o", {
      kind: "recipe",
      recipe: initial2.recipe,
      base: initial2.base,
      name: "Hovězí guláš",
    });

    h2.setDraft({
      ...h2.draft,
      ingredients: [{ ...must(h2.draft.ingredients[0]), amount: "3" }],
    });
    expect(await h2.save()).toEqual({ kind: "saved" });
    expect(home2.list().conflicts).toEqual([]);
    expect(h2.recipe().name).toBe("Hovězí guláš");
    expect(h2.recipe().ingredients[0]?.amount).toBe(3);
  });

  test("preserves real same-field conflicts even after an unrelated autosave", async () => {
    const home = household();
    const initial = createRecipe(home, "Boršč", [{ name: "Brambory", amount: "500", unit: "g" }]);
    const h = makeHarness(initial, home);

    // Another phone edits ingredients concurrently.
    home.send("o", {
      kind: "recipe",
      recipe: initial.recipe,
      base: initial.base,
      ingredients: [...initial.ingredients, { item: "beet", name: "Řepa", amount: 2, unit: "ks" }],
    });

    // Local phone first edits name (merges cleanly).
    h.setDraft({ ...h.draft, name: "Boršč babičky" });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(home.list().conflicts).toEqual([]);

    // Local phone then edits ingredients without having seen Řepa -> must raise conflict on ingredients!
    h.setDraft({
      ...h.draft,
      ingredients: [{ ...must(h.draft.ingredients[0]), amount: "700" }],
    });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(home.list().conflicts).toHaveLength(1);
    expect(home.list().conflicts[0]?.id).toContain("ingredients");

    // Simultaneous edit to both name and ingredients when bases diverge splits cleanly.
    const plan = recipeEditPlan({
      current: { ...initial, base: "remote-2", ingredients: [] },
      baseline: {
        name: "Boršč",
        nameBase: "local-1",
        ingredients: initial.ingredients,
        ingredientsBase: "orig-0",
      },
      draft: {
        name: "Nový název",
        ingredients: [
          {
            ...emptyIngredient,
            item: must(initial.ingredients[0]).item,
            name: "Brambory",
            amount: "900",
            unit: "g",
          },
        ],
      },
      catalog: home.list().catalog,
      units: ["g"],
      id: ids("x"),
    });
    expect(plan.ok && plan.value.intents).toHaveLength(2);
    expect(plan.ok && plan.value.intents[0]).toMatchObject({
      base: "remote-2",
      name: "Nový název",
    });
    expect(plan.ok && plan.value.intents[1]).toMatchObject({ base: "orig-0" });
  });

  test("handles persistence failures and retries cleanly, and stops on membership change", async () => {
    const home = household();
    const initial = createRecipe(home, "Kaše", [{ name: "Mléko", amount: "1", unit: "l" }]);
    const h = makeHarness(initial, home);

    h.setFailRecord(true);
    h.setDraft({ ...h.draft, name: "Ovesná kaše" });
    const failed = await h.save();
    expect(failed.kind).toBe("failed");
    expect(h.recipe().name).toBe("Kaše");

    // Recovers on retry.
    h.setFailRecord(false);
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(h.recipe().name).toBe("Ovesná kaše");

    // Membership change before save aborts as noop.
    h.setMembership("other");
    expect(await h.save()).toEqual({ kind: "noop" });
    expect(h.queued).toEqual([]);
  });

  test("pausing in the ingredient and unit fields never adds partial catalog entries", async () => {
    const home = household();
    const h = makeHarness(createRecipe(home, "Polévka", []), home);
    const controller = createAutosave({
      delayMs: 10,
      save: h.saveEffect,
      onError: () => undefined,
      fork: (effect) => {
        const fiber = Effect.runFork(effect);
        return () => fiber.interruptUnsafe();
      },
    });
    const type = (name: string, unit: string) => {
      h.setDraft({
        ...h.draft,
        ingredients: [
          { ...emptyIngredient, name, unit, amount: "2" },
          ...h.draft.ingredients.slice(1),
        ],
      });
      controller.schedule("blur");
    };
    controller.schedule();
    type("Česn", "");
    await Effect.runPromise(Effect.sleep("30 millis"));
    expect(h.recorded).toEqual([]);
    type("Česnek", "str");
    await Effect.runPromise(Effect.sleep("30 millis"));
    expect(h.recorded).toEqual([]);
    type("Česnek", "stroužek");
    // Leaving the field saves the typed ingredient directly without a creation modal.
    controller.schedule();
    await Effect.runPromise(Effect.sleep("20 millis"));
    expect(h.recipe().ingredients[0]).toMatchObject({ name: "Česnek", unit: "stroužek" });
    expect(h.recorded).toContainEqual({ kind: "unit", unit: "stroužek" });
    controller.dispose();
  });

  test("integrates with createAutosave for debounced edits and unmount flush", async () => {
    const home = household();
    const initial = createRecipe(home, "Rizoto", []);
    const h = makeHarness(initial, home);
    const errors: string[] = [];
    const controller = createAutosave({
      delayMs: 20,
      fork: (effect) => {
        const fiber = Effect.runFork(effect);
        return () => fiber.interruptUnsafe();
      },
      onError: (e) => errors.push(e),
      save: h.saveEffect,
    });

    h.setDraft({ ...h.draft, name: "Houbové rizoto" });
    controller.schedule();
    controller.dispose();
    await Effect.runPromise(Effect.sleep("15 millis"));
    expect(h.recipe().name).toBe("Houbové rizoto");
    expect(h.recorded).toHaveLength(1);
    expect(errors).toEqual([""]);
  });

  test("preserves an untouched historical dotted unit while resolving newly edited units canonically", async () => {
    const home = household();
    home.send("f", {
      kind: "recipe",
      recipe: "r-old",
      base: "",
      name: "Omeleta",
      ingredients: [
        { item: "egg", name: "Vejce", amount: 3, unit: "ks." },
        { item: "onion", name: "Cibule", amount: 100, unit: "g" },
      ],
    });
    const initial = must(home.list().recipes[0]);
    const h = makeHarness(initial, home);

    // Renaming alone must not rewrite the untouched historical "ks." line.
    h.setDraft({ ...h.draft, name: "Sýrová omeleta" });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(h.recipe().ingredients[0]?.unit).toBe("ks.");

    // Explicitly changing another line's unit to "ks." resolves to canonical "ks".
    h.setDraft({
      ...h.draft,
      ingredients: [
        must(h.draft.ingredients[0]),
        { ...must(h.draft.ingredients[1]), amount: "1", unit: "ks." },
      ],
    });
    expect(await h.save()).toEqual({ kind: "saved" });
    expect(h.recipe().ingredients[1]).toMatchObject({ amount: 1, unit: "ks" });
  });
});

test("retyping the current mobile ingredient keeps its identity when the shared name later changes", async () => {
  const home = household();
  const initial = createRecipe(home, "Polévka", [{ name: "Mrkev", amount: "1", unit: "g" }]);
  const h = makeHarness(initial, home);
  const originalId = must(initial.ingredients[0]).item;
  h.setDraft({ ...h.draft, ingredients: [searched("mrkev")(must(h.draft.ingredients[0]))] });
  expect(await h.save()).toEqual({ kind: "noop" });
  home.send("other", {
    kind: "set",
    item: originalId,
    name: "Karotka",
    unit: "",
    amount: null,
    photoOnly: true,
  });
  expect(home.list().catalog.get(originalId)).toBe("Karotka");
  h.setDraft({ ...h.draft, ingredients: [{ ...must(h.draft.ingredients[0]), amount: "2" }] });
  expect(await h.save()).toEqual({ kind: "saved" });
  expect(h.recipe().ingredients).toEqual([
    { item: originalId, name: "Karotka", amount: 2, unit: "g" },
  ]);
});
