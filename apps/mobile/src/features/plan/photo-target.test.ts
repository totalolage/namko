import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { Intent, Recipe } from "../core";
import { household, ids } from "../operations-fixture";
import { addIntent, draftOf, editIntents } from "../shopping/draft";
import type { Photo } from "./photo";
import {
  decideItemPhoto,
  existingItem,
  makePhotoPersister,
  ownerOfTarget,
  photoOnlyIntent,
  recipeEditorPhoto,
} from "./photo-target";
import { emptyIngredient, queuedPhotos, recipeDraft, recipeIntent } from "./plan";
import { chooseAll } from "./recipe-fixture";

const photoA: Photo = { bytes: new Uint8Array([1, 2]), type: "image/jpeg" };
const photoB: Photo = { bytes: new Uint8Array([3, 4]), type: "image/png" };

const must = <A>(value: A | undefined): A => {
  if (value === undefined) throw new Error("missing value");
  return value;
};

function makeHarness(overrides?: {
  readonly failPhoto?: boolean;
  readonly failRecord?: boolean;
  readonly onPhotoStart?: () => void;
}) {
  const home = household();
  const nextPhoto = ids("photo");
  let membership = "f";
  const queued: Photo[] = [];
  const recorded: Intent[] = [];
  const remembered: Array<{ readonly id: string; readonly photo: Photo }> = [];
  const persist = makePhotoPersister({
    snapshot: () => ({ client: { membership, operations: home.operations } }),
    photo: (photo) =>
      Effect.suspend(() => {
        overrides?.onPhotoStart?.();
        if (overrides?.failPhoto === true) return Effect.fail("storage-full");
        queued.push(photo);
        return Effect.succeed(nextPhoto());
      }),
    record: (intent) =>
      Effect.suspend(() => {
        if (overrides?.failRecord === true) return Effect.fail("write-failed");
        recorded.push(intent);
        home.send(membership, intent);
        return Effect.void;
      }),
    remember: (id, photo) => {
      remembered.push({ id, photo });
    },
  });
  return {
    home,
    persist,
    queued,
    recorded,
    remembered,
    setMembership: (next: string) => {
      membership = next;
    },
  };
}

function createRecipe(
  home: ReturnType<typeof household>,
  name: string,
  ingredients: readonly { readonly name: string; readonly amount: string; readonly unit: string }[],
): Recipe {
  const result = recipeIntent({
    recipe: undefined,
    draft: chooseAll({ catalog: home.list().catalog, id: ids(`${name}-item`) })({
      name,
      ingredients: Arr.map(ingredients, (line) => ({ ...emptyIngredient, ...line })),
    }),
    catalog: home.list().catalog,
    id: ids("r"),
  });
  if (!result.ok) throw new Error(result.error);
  home.send("f", Option.getOrThrow(result.value));
  return must(home.list().recipes.at(-1));
}

describe("target resolution for existing vs new entities", () => {
  const catalog = new Map([
    ["milk", "Mléko"],
    ["flour", "Mouka"],
  ]);

  test("existingItem resolves explicit ids and diacritic-insensitive exact catalog names", () => {
    expect(existingItem({ item: "milk", name: "Cokoliv", catalog })).toBe("milk");
    expect(existingItem({ item: undefined, name: "  mleko ", catalog })).toBe("milk");
    expect(existingItem({ item: undefined, name: "Mléko", catalog })).toBe("milk");
    expect(existingItem({ item: undefined, name: "Kefír", catalog })).toBeUndefined();
    expect(existingItem({ item: undefined, name: "   ", catalog })).toBeUndefined();
  });

  test("decideItemPhoto persists fixed items, stages genuinely new drafts and drops stale renames", () => {
    expect(
      decideItemPhoto({
        startedName: "Mléko",
        current: { kind: "fixed", item: "milk" },
        catalog,
      }),
    ).toEqual({ kind: "persist", owner: { item: "milk" } });
    // Renaming a fixed shopping item in the edit sheet still targets that same item.
    expect(
      decideItemPhoto({
        startedName: "Mléko",
        current: { kind: "fixed", item: "milk" },
        catalog,
      }),
    ).toEqual({ kind: "persist", owner: { item: "milk" } });
    // Draft matching catalog by typed text persists immediately.
    expect(
      decideItemPhoto({
        startedName: "mleko",
        current: { kind: "draft", item: undefined, name: "Mléko " },
        catalog,
      }),
    ).toEqual({ kind: "persist", owner: { item: "milk" } });
    // Genuinely new item stages until created.
    expect(
      decideItemPhoto({
        startedName: "Kefír",
        current: { kind: "draft", item: undefined, name: "Kefír" },
        catalog,
      }),
    ).toEqual({ kind: "stage" });
    // Changing the draft's name while photo work is in flight drops the stale completion.
    expect(
      decideItemPhoto({
        startedName: "Mléko",
        current: { kind: "draft", item: undefined, name: "Cukr" },
        catalog,
      }),
    ).toEqual({ kind: "ignore" });
    // An item being created never attaches its photo to an existing item, even one named alike.
    expect(decideItemPhoto({ startedName: "Mléko", current: { kind: "new" }, catalog })).toEqual({
      kind: "stage",
    });
  });

  test("recipeEditorPhoto stages only for new recipes and shows the stored photo for existing ones", () => {
    expect(recipeEditorPhoto({ recipe: undefined, staged: photoA })).toEqual({
      current: "",
      photo: photoA,
    });
    const existing: Recipe = {
      recipe: "r1",
      base: "b1",
      name: "Polévka",
      photo: "p1",
      ingredients: [],
    };
    expect(recipeEditorPhoto({ recipe: existing, staged: photoA })).toEqual({
      current: "p1",
      photo: undefined,
    });
  });
});

describe("immediate photo persistence for existing recipes", () => {
  test("saves photo-only intent without unsaved edits, survives cancel and avoids duplicate or stale base on submit", async () => {
    const h = makeHarness();
    const initial = createRecipe(h.home, "Polévka", [{ name: "Mrkev", amount: "2", unit: "ks" }]);
    // User has unsaved draft edits open in the recipe editor.
    const editedDraft = { ...recipeDraft(initial), name: "Zeleninová polévka" };

    const saved = await Effect.runPromise(
      h.persist({ membership: "f", owner: ownerOfTarget({ recipe: initial }), photo: photoA }),
    );
    expect(saved).toBe(true);
    expect(h.queued).toEqual([photoA]);
    expect(h.recorded).toEqual([
      { kind: "recipe", recipe: initial.recipe, base: initial.base, photo: "photo-1" },
    ]);
    expect(h.remembered).toEqual([{ id: "photo-1", photo: photoA }]);

    // Unsaved draft rename was NOT sent; canceling now preserves the photo and original name.
    const afterPhoto = must(h.home.list().recipes[0]);
    expect(afterPhoto.photo).toBe("photo-1");
    expect(afterPhoto.name).toBe("Polévka");
    expect(afterPhoto.base).not.toBe(initial.base);

    // Submitting with no other edits sends nothing (no duplicate save).
    const untouched = recipeIntent({
      recipe: afterPhoto,
      draft: recipeDraft(initial),
      catalog: h.home.list().catalog,
      id: ids("x"),
    });
    expect(untouched).toEqual({ ok: true, value: Option.none() });

    // Submitting the pending rename uses the updated base and does not resend the photo.
    const submitRename = recipeIntent({
      recipe: afterPhoto,
      draft: editedDraft,
      catalog: h.home.list().catalog,
      id: ids("x"),
    });
    if (!submitRename.ok) throw new Error(submitRename.error);
    const renameIntent = Option.getOrThrow(submitRename.value);
    expect(renameIntent).toEqual({
      kind: "recipe",
      recipe: initial.recipe,
      base: afterPhoto.base,
      name: "Zeleninová polévka",
    });
    expect(renameIntent.photo).toBeUndefined();
    h.home.send("f", renameIntent);
    expect(h.home.list().conflicts).toEqual([]);
    expect(h.home.list().recipes[0]).toMatchObject({
      name: "Zeleninová polévka",
      photo: "photo-1",
    });
  });

  test("sequential photo replacements and concurrent unrelated edits advance base, while concurrent photo edits preserve conflicts", async () => {
    const h = makeHarness();
    const initial = createRecipe(h.home, "Salát", []);
    const startedOwner = ownerOfTarget({ recipe: initial });

    // Concurrent unrelated rename arrives while photo A is in flight.
    h.home.send("o", {
      kind: "recipe",
      recipe: initial.recipe,
      base: initial.base,
      name: "Salát!",
    });
    const afterRename = must(h.home.list().recipes[0]);

    expect(
      await Effect.runPromise(h.persist({ membership: "f", owner: startedOwner, photo: photoA })),
    ).toBe(true);
    expect(h.recorded[0]).toEqual({
      kind: "recipe",
      recipe: initial.recipe,
      base: afterRename.base,
      photo: "photo-1",
    });
    expect(h.home.list().conflicts).toEqual([]);

    // Second immediate photo starts from updated recipe state and advances cleanly.
    const afterFirst = must(h.home.list().recipes[0]);
    expect(
      await Effect.runPromise(
        h.persist({
          membership: "f",
          owner: ownerOfTarget({ recipe: afterFirst }),
          photo: photoB,
        }),
      ),
    ).toBe(true);
    expect(h.home.list().recipes[0]?.photo).toBe("photo-2");
    expect(h.home.list().conflicts).toEqual([]);

    // Concurrent photo replacement from another member keeps the original base so conflict is detected.
    const beforeConflict = must(h.home.list().recipes[0]);
    const staleOwner = ownerOfTarget({ recipe: beforeConflict });
    h.home.send("o", {
      kind: "recipe",
      recipe: initial.recipe,
      base: beforeConflict.base,
      photo: "other-photo",
    });
    const intent = photoOnlyIntent({
      owner: staleOwner,
      id: "photo-3",
      operations: h.home.operations,
    });
    expect(intent).toEqual({
      kind: "recipe",
      recipe: initial.recipe,
      base: beforeConflict.base,
      photo: "photo-3",
    });
    h.home.send("f", must(intent));
    expect(h.home.list().conflicts).toHaveLength(1);
  });
});

describe("immediate photo persistence for existing household items across editors", () => {
  test("shopping edit sheet persists photo-only without touching quantity or name and later submit skips duplicate writes", async () => {
    const h = makeHarness();
    h.home.send("f", { kind: "add", item: "milk", name: "Mléko", amount: 2, unit: "l" });
    const row = must(h.home.list().rows[0]);
    const baseline = draftOf(row);

    expect(
      await Effect.runPromise(
        h.persist({ membership: "f", owner: { item: row.item }, photo: photoA }),
      ),
    ).toBe(true);
    expect(h.recorded).toEqual([
      { kind: "set", item: "milk", unit: "", amount: null, photoOnly: true, itemPhoto: "photo-1" },
    ]);
    expect(h.home.list().itemPhotos.get("milk")).toBe("photo-1");
    expect(h.home.list().rows[0]).toMatchObject({ name: "Mléko", amount: 2, unit: "l" });

    // Closing or submitting without other changes emits zero intents.
    expect(editIntents({ ...baseline, baseline })(row)).toEqual({ ok: true, value: [] });
    // Submitting a later amount change emits only the amount edit with no itemPhoto.
    expect(editIntents({ ...baseline, amount: "4", baseline })(row)).toEqual({
      ok: true,
      value: [{ kind: "set", item: "milk", unit: "l", amount: 4 }],
    });
  });

  test("add sheet saves existing item photos at once; recipes queue only created items", async () => {
    const h = makeHarness();
    h.home.send("f", { kind: "add", item: "milk", name: "Mléko", amount: 1, unit: "l" });
    h.home.send("f", { kind: "remove", item: "milk", unit: "l" });
    expect(h.home.list().rows).toEqual([]);

    // User types "Mléko" in AddScreen and adds a photo -> persists immediately without adding to list.
    const decision = decideItemPhoto({
      startedName: "Mléko",
      current: { kind: "draft", item: undefined, name: "Mléko" },
      catalog: h.home.list().catalog,
    });
    expect(decision).toEqual({ kind: "persist", owner: { item: "milk" } });
    if (decision.kind !== "persist") throw new Error("expected persist");
    expect(
      await Effect.runPromise(h.persist({ membership: "f", owner: decision.owner, photo: photoA })),
    ).toBe(true);
    expect(h.home.list().itemPhotos.get("milk")).toBe("photo-1");
    expect(h.home.list().rows).toEqual([]);

    // Later submitting AddScreen adds the item without itemPhoto.
    const added = addIntent({
      draft: { name: "Mléko", amount: "2", unit: "l" },
      catalog: h.home.list().catalog,
      id: ids("n"),
      chosen: undefined,
    });
    expect(added).toEqual({
      ok: true,
      value: { kind: "add", item: "milk", name: "Mléko", amount: 2, unit: "l" },
    });

    // Recipe editor with one existing item (no staged photo) and one created item (staged photo).
    const draft = {
      name: "Palačinky",
      ingredients: [
        { ...emptyIngredient, item: "milk", name: "Mléko", amount: "1", unit: "l" },
        { ...emptyIngredient, item: "dill", name: "Kopr" },
      ],
      fresh: [{ item: "dill", name: "Kopr", photo: photoB, packs: [] }],
    };
    expect(queuedPhotos(draft)).toEqual([{ item: "dill", photo: photoB }]);
  });
});

describe("failure and isolation handling", () => {
  test("photo queue failure and record failure return false without corrupting prior state", async () => {
    const failedQueue = makeHarness({ failPhoto: true });
    failedQueue.home.send("f", { kind: "add", item: "milk", name: "Mléko", amount: 1, unit: "l" });
    expect(
      await Effect.runPromise(
        failedQueue.persist({ membership: "f", owner: { item: "milk" }, photo: photoA }),
      ),
    ).toBe(false);
    expect(failedQueue.recorded).toEqual([]);
    expect(failedQueue.remembered).toEqual([]);
    expect(failedQueue.home.list().itemPhotos.get("milk")).toBeUndefined();

    const failedRecord = makeHarness({ failRecord: true });
    failedRecord.home.send("f", {
      kind: "add",
      item: "milk",
      name: "Mléko",
      amount: 1,
      unit: "l",
    });
    expect(
      await Effect.runPromise(
        failedRecord.persist({ membership: "f", owner: { item: "milk" }, photo: photoA }),
      ),
    ).toBe(false);
    expect(failedRecord.home.list().itemPhotos.get("milk")).toBeUndefined();
  });

  test("membership change or missing recipe stops immediate persistence cleanly", async () => {
    const h = makeHarness();
    const recipe = createRecipe(h.home, "Polévka", []);
    // Missing recipe never queues bytes.
    expect(
      await Effect.runPromise(
        h.persist({
          membership: "f",
          owner: { recipe: "missing", base: "b", photo: "" },
          photo: photoA,
        }),
      ),
    ).toBe(false);
    expect(h.queued).toEqual([]);

    // Membership change before persisting never queues or records.
    h.setMembership("other");
    expect(
      await Effect.runPromise(
        h.persist({ membership: "f", owner: ownerOfTarget({ recipe }), photo: photoA }),
      ),
    ).toBe(false);
    expect(h.queued).toEqual([]);
    expect(h.recorded).toEqual([]);

    // Membership change mid-flight (during host.photo) never records into the new membership.
    const midFlight = makeHarness({
      onPhotoStart: () => {
        midFlight.setMembership("other");
      },
    });
    const r = createRecipe(midFlight.home, "Guláš", []);
    expect(
      await Effect.runPromise(
        midFlight.persist({ membership: "f", owner: ownerOfTarget({ recipe: r }), photo: photoA }),
      ),
    ).toBe(false);
    expect(midFlight.recorded).toEqual([]);
    expect(midFlight.remembered).toEqual([]);
  });
});
