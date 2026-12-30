import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Random from "effect/Random";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import {
  type EnrichmentManifest,
  emptyEnrichmentManifest,
} from "../../../packages/core/src/enrichment";
import type { Operation } from "../../../packages/core/src/operations";
import { AppMessage, type EditOrigin } from "../src/app/messages";
import { Perform, RequestRecipeImage } from "../src/app/perform";
import {
  fresh,
  Household,
  HouseholdError,
  type Intent,
  type RecipeImageRegenerateInput,
} from "../src/household";
import { by, op, ready } from "./fixtures";

const currentRecipe = op({
  kind: "recipe",
  recipe: "r1",
  base: "",
  name: "Polévka",
  ingredients: [{ item: "salt", name: "Sůl", unit: "g", amount: 1 }],
});
const sent: Intent[] = [];
const regenerated: RecipeImageRegenerateInput[] = [];
const fake = Layer.succeed(
  Household,
  Household.of({
    states: Stream.make(ready([currentRecipe])),
    enrichments: Stream.make({ manifest: emptyEnrichmentManifest, blobs: {} }),
    send: (intent) =>
      intent.kind === "remove"
        ? Effect.fail(HouseholdError.make({ reason: "stale", detail: "no household" }))
        : Effect.sync(() => {
            sent.push(intent);
          }),
    sync: Effect.void,
    enrichmentSettings: Effect.fail(HouseholdError.make({ reason: "offline", detail: "offline" })),
    updateEnrichmentSettings: () =>
      Effect.fail(HouseholdError.make({ reason: "offline", detail: "offline" })),
    regenerateRecipeImage: (input) =>
      input.recipe === "bad"
        ? Effect.fail(HouseholdError.make({ reason: "invalid", detail: "stale reference" }))
        : Effect.sync(() => {
            regenerated.push(input);
            return { queued: true };
          }),
    signIn: Effect.void,
    signOutSnapshot: Effect.succeed({ pending: 0, membership: "me", sessionEpoch: 1 }),
    signOut: () => Effect.succeed({ kind: "signed-out" }),
    members: Effect.fail(HouseholdError.make({ reason: "offline", detail: "offline" })),
    invite: () => Effect.void,
    decide: () => Effect.void,
    remove: () => Effect.void,
  }),
);

const perform = (action: Parameters<typeof Perform.make>[0]["action"], source?: EditOrigin) =>
  Perform.make({ action, origin: source }).effect.pipe(
    Effect.provide(Perform.layer.pipe(Layer.provide(fake))),
    Random.withSeed(7),
    Effect.runPromise,
  );

const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const uuid = /^[0-9a-f-]{36}$/;

test("settings journal acknowledgements are distinct from unrelated records", async () => {
  const result = await perform({
    _tag: "Record",
    intent: { kind: "settings", activeIdleMinutes: 45, doneIdleMinutes: 10, routeGapMinutes: 35 },
  });
  expect(result).toEqual(AppMessage.SucceededAction({ action: "Record", thresholds: true }));
});

test("fresh identities are version 4 UUIDs", async () => {
  const id = await fresh.pipe(Random.withSeed(1), Effect.runPromise);
  expect(id).toMatch(uuidV4);
});

test("journal actions mint fresh identities and omit absent labels", async () => {
  sent.length = 0;
  await perform({ _tag: "AddItem", item: null, name: "Mléko", unit: "l", amount: 1 });
  await perform({ _tag: "AddItem", item: "milk", name: "Mléko", unit: "l", amount: 1 });
  await perform({ _tag: "Buy", item: "milk", unit: "l", amount: 1, label: null });
  const [added, existing, bought] = sent;
  expect(added).toMatchObject({ kind: "add", name: "Mléko" });
  expect(added?.kind === "add" && added.item).not.toBe("milk");
  expect(existing).toMatchObject({ kind: "add", item: "milk" });
  expect(bought).toMatchObject({ kind: "buy", item: "milk", amount: 1 });
  expect(bought !== undefined && "label" in bought).toBe(false);
});

test("recipes send only changed fields and give new ingredients item identities", async () => {
  sent.length = 0;
  await perform({
    _tag: "SaveRecipe",
    recipe: "r1",
    base: "v1",
    name: null,
    ingredients: [{ item: "", name: "Brambory", unit: "kg", amount: 1 }],
  });
  const [recipe] = sent;
  expect(recipe).toMatchObject({ kind: "recipe", recipe: "r1", base: "v1" });
  expect(recipe !== undefined && "name" in recipe).toBe(false);
  expect(recipe !== undefined && "photo" in recipe).toBe(false);
  expect(recipe?.kind === "recipe" && recipe.ingredients?.[0]?.item).toMatch(uuid);
});

test("new ingredients named alike share one fresh item", async () => {
  sent.length = 0;
  await perform({
    _tag: "SaveRecipe",
    recipe: "r1",
    base: "v1",
    name: null,
    ingredients: [
      { item: "", name: "Koriandr", unit: "g", amount: 5 },
      { item: "milk", name: "Mléko", unit: "l", amount: 1 },
      { item: "", name: " koriandr", unit: "", amount: null },
      { item: "", name: "Sůl", unit: "", amount: null },
    ],
  });
  const [recipe] = sent;
  const items = recipe?.kind === "recipe" ? Arr.map(recipe.ingredients ?? [], (i) => i.item) : [];
  expect(items[0]).toMatch(uuid);
  expect(items[1]).toBe("milk");
  expect(items[2]).toBe(items[0]);
  expect(items[3]).toMatch(uuid);
  expect(items[3]).not.toBe(items[0]);
});

test("shopping additions and recipes record no user-initiated photo fields", async () => {
  sent.length = 0;
  await perform({
    _tag: "AddItem",
    item: null,
    name: "Jogurt",
    unit: "",
    amount: null,
  });
  await perform({
    _tag: "SaveRecipe",
    recipe: "r1",
    base: "v1",
    name: null,
    ingredients: [
      { item: "", name: "Vejce", unit: "", amount: null },
      { item: "milk", name: "Mléko", unit: "l", amount: 1 },
    ],
  });
  const [added, recipe] = sent;
  expect(added).toEqual({
    kind: "add",
    item: expect.stringMatching(uuid),
    name: "Jogurt",
    unit: "",
    amount: null,
  });
  expect(recipe).toEqual({
    kind: "recipe",
    recipe: "r1",
    base: "v1",
    ingredients: [
      { item: expect.stringMatching(uuid), name: "Vejce", unit: "", amount: null },
      { item: "milk", name: "Mléko", unit: "l", amount: 1 },
    ],
  });
});

test("refusals become messages the view explains", async () => {
  expect(
    await perform({ _tag: "Record", intent: { kind: "remove", item: "milk", unit: "l" } }),
  ).toEqual(AppMessage.FailedAction({ action: "Record", reason: "stale", detail: "no household" }));
  expect(await perform({ _tag: "LoadAiSettings" })).toEqual(
    AppMessage.FailedAction({ action: "LoadAiSettings", reason: "offline", detail: "offline" }),
  );
  expect(await perform({ _tag: "LoadMembers" })).toEqual(
    AppMessage.FailedAction({ action: "LoadMembers", reason: "offline", detail: "offline" }),
  );
});

const previous = {
  recipe: "r1",
  name: "Polévka",
  nameBase: "opening",
  ingredients: [{ item: "", name: "Sůl", unit: "g", amount: 1 }],
  ingredientsBase: "opening",
};
const origin = { membership: "me", previous };

test("a queued edit reuses an ingredient created by the previous save", async () => {
  sent.length = 0;
  await perform(
    {
      _tag: "SaveRecipe",
      recipe: "r1",
      base: "opening",
      name: null,
      ingredients: [{ item: "", name: "Sůl", unit: "g", amount: 2 }],
    },
    origin,
  );
  expect(sent).toEqual([
    {
      kind: "recipe",
      recipe: "r1",
      base: currentRecipe.id,
      ingredients: [{ item: "salt", name: "Sůl", unit: "g", amount: 2 }],
    },
  ]);
});

test("a queued edit resolves translated aliases from enrichments and refreshes renamed catalog items", async () => {
  const ops: Operation[] = [
    op({
      kind: "recipe",
      recipe: "r1",
      base: "",
      name: "Kaše",
      ingredients: [{ item: "milk", name: "Mléko", unit: "l", amount: 1 }],
    }),
  ];
  const manifest: EnrichmentManifest = {
    ...emptyEnrichmentManifest,
    revision: 1,
    translations: { "ingredient:milk": { uk: "Молоко" } },
  };
  const recorded: Intent[] = [];
  const layer = Perform.layer.pipe(
    Layer.provide(
      Layer.succeed(
        Household,
        Household.of({
          states: Stream.sync(() => ready([...ops])),
          enrichments: Stream.sync(() => ({ manifest, blobs: {} })),
          send: (intent) =>
            Effect.sync(() => {
              recorded.push(intent);
              ops.push(op(intent));
            }),
          sync: Effect.void,
          enrichmentSettings: Effect.fail(
            HouseholdError.make({ reason: "offline", detail: "offline" }),
          ),
          updateEnrichmentSettings: () =>
            Effect.fail(HouseholdError.make({ reason: "offline", detail: "offline" })),
          regenerateRecipeImage: () =>
            Effect.fail(HouseholdError.make({ reason: "offline", detail: "offline" })),
          signIn: Effect.void,
          signOutSnapshot: Effect.succeed({ pending: 0, membership: "me", sessionEpoch: 1 }),
          signOut: () => Effect.succeed({ kind: "signed-out" }),
          members: Effect.fail(HouseholdError.make({ reason: "offline", detail: "offline" })),
          invite: () => Effect.void,
          decide: () => Effect.void,
          remove: () => Effect.void,
        }),
      ),
    ),
  );
  const msg = await Perform.make({
    action: {
      _tag: "SaveRecipe",
      recipe: "r1",
      base: "opening",
      name: null,
      ingredients: [{ item: "", name: "Молоко", unit: "l", amount: 2 }],
    },
    origin: {
      membership: "me",
      previous: {
        recipe: "r1",
        name: "Kaše",
        nameBase: "opening",
        ingredients: [{ item: "", name: "Молоко", unit: "l", amount: 1 }],
        ingredientsBase: "opening",
      },
    },
  }).effect.pipe(Effect.provide(layer), Random.withSeed(9), Effect.runPromise);

  expect(recorded).toEqual([
    {
      kind: "recipe",
      recipe: "r1",
      base: ops[0]?.id ?? "",
      ingredients: [{ item: "milk", name: "Mléko", unit: "l", amount: 2 }],
    },
  ]);
  expect(msg).toEqual(
    AppMessage.SucceededAction({
      action: "SaveRecipe",
      committed: {
        membership: "me",
        recipe: "r1",
        ingredients: [{ item: "milk", name: "Молоко", unit: "l", amount: 2 }],
        ingredientsBase: ops[1]?.id ?? "",
      },
    }),
  );
});

test("a competing rename keeps the earlier base for conflict detection and does not advance nameBase", async () => {
  const ops: Operation[] = [
    op({
      kind: "recipe",
      recipe: "r1",
      base: "",
      name: "Vývar",
      ingredients: [{ item: "salt", name: "Sůl", unit: "g", amount: 1 }],
    }),
    by({ membership: "other", trip: 0 })({
      kind: "recipe",
      recipe: "r1",
      base: "",
      name: "Polévka",
    }),
  ];
  // Fix op2's base to op1 so projection sees a genuine concurrent rename.
  const first = ops[0];
  if (first === undefined) throw new Error("missing initial op");
  ops[1] = by({ membership: "other", trip: 0 })({
    kind: "recipe",
    recipe: "r1",
    base: first.id,
    name: "Polévka",
  });
  const recorded: Intent[] = [];
  const layer = Perform.layer.pipe(
    Layer.provide(
      Layer.succeed(
        Household,
        Household.of({
          states: Stream.sync(() => ready([...ops])),
          enrichments: Stream.sync(() => ({ manifest: emptyEnrichmentManifest, blobs: {} })),
          send: (intent) =>
            Effect.sync(() => {
              recorded.push(intent);
              ops.push(op(intent));
            }),
          sync: Effect.void,
          enrichmentSettings: Effect.fail(
            HouseholdError.make({ reason: "offline", detail: "offline" }),
          ),
          updateEnrichmentSettings: () =>
            Effect.fail(HouseholdError.make({ reason: "offline", detail: "offline" })),
          regenerateRecipeImage: () =>
            Effect.fail(HouseholdError.make({ reason: "offline", detail: "offline" })),
          signIn: Effect.void,
          signOutSnapshot: Effect.succeed({ pending: 0, membership: "me", sessionEpoch: 1 }),
          signOut: () => Effect.succeed({ kind: "signed-out" }),
          members: Effect.fail(HouseholdError.make({ reason: "offline", detail: "offline" })),
          invite: () => Effect.void,
          decide: () => Effect.void,
          remove: () => Effect.void,
        }),
      ),
    ),
  );
  const msg = await Perform.make({
    action: {
      _tag: "SaveRecipe",
      recipe: "r1",
      base: first.id,
      name: "Guláš",
      ingredients: null,
    },
    origin: {
      membership: "me",
      previous: {
        recipe: "r1",
        name: "Vývar",
        nameBase: first.id,
        ingredients: [{ item: "salt", name: "Sůl", unit: "g", amount: 1 }],
        ingredientsBase: first.id,
      },
    },
  }).effect.pipe(Effect.provide(layer), Random.withSeed(7), Effect.runPromise);

  expect(recorded).toMatchObject([{ base: first.id, name: "Guláš" }]);
  // Conflicted rename did not apply, so committed omits nameBase.
  expect(msg).toEqual(
    AppMessage.SucceededAction({
      action: "SaveRecipe",
      committed: { membership: "me", recipe: "r1" },
    }),
  );
});

test("a queued edit cannot cross households, and failed writes retain their origin", async () => {
  sent.length = 0;
  const other = { ...origin, membership: "someone-else" };
  expect(
    await perform(
      { _tag: "Record", intent: { kind: "set", item: "salt", unit: "g", amount: 2 } },
      other,
    ),
  ).toEqual(AppMessage.FailedEdit({ origin: other }));
  expect(
    await perform({ _tag: "Record", intent: { kind: "remove", item: "milk", unit: "l" } }, origin),
  ).toEqual(AppMessage.FailedEdit({ origin }));
  expect(sent).toEqual([]);
});

test("RegenerateRecipeImage routes online through household boundary with exact fields and maps errors", async () => {
  const request = (action: Parameters<typeof RequestRecipeImage.make>[0]["action"]) =>
    RequestRecipeImage.make({ action }).effect.pipe(
      Effect.provide(RequestRecipeImage.layer.pipe(Layer.provide(fake))),
      Effect.runPromise,
    );
  regenerated.length = 0;
  const sha = Str.repeat(64)("a");
  expect(
    await request({
      _tag: "RegenerateRecipeImage",
      recipe: "r1",
      instructions: "světlejší",
      referenceSha256: sha,
    }),
  ).toEqual(AppMessage.RecipeImageResult({ recipe: "r1", failure: null }));
  expect(regenerated).toEqual([{ recipe: "r1", instructions: "světlejší", referenceSha256: sha }]);

  expect(
    await request({
      _tag: "RegenerateRecipeImage",
      recipe: "bad",
    }),
  ).toEqual(AppMessage.RecipeImageResult({ recipe: "bad", failure: "invalid" }));
});
