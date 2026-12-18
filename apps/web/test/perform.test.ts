import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Random from "effect/Random";
import * as Stream from "effect/Stream";
import { emptyEnrichmentManifest } from "../../../packages/core/src/enrichment";
import { AppMessage, type EditOrigin } from "../src/app/messages";
import { Perform } from "../src/app/perform";
import { fresh, GenerationError, Household, HouseholdError, type Intent } from "../src/household";
import { op, ready } from "./fixtures";

const currentRecipe = op({
  kind: "recipe",
  recipe: "r1",
  base: "",
  name: "Polévka",
  ingredients: [{ item: "salt", name: "Sůl", unit: "g", amount: 1 }],
});
const sent: Intent[] = [];
const fake = Layer.succeed(
  Household,
  Household.of({
    states: Stream.make(ready([currentRecipe])),
    enrichments: Stream.make({ manifest: emptyEnrichmentManifest, blobs: {} }),
    send: (intent) =>
      intent.kind === "join"
        ? Effect.fail(HouseholdError.make({ reason: "stale", detail: "no household" }))
        : Effect.sync(() => {
            sent.push(intent);
          }),
    sync: Effect.void,
    photo: (file) =>
      file.size === 0
        ? Effect.fail(
            HouseholdError.make({ reason: "invalid", detail: "The photo could not be read" }),
          )
        : Effect.succeed("photo-1"),
    generatePhoto: () => Effect.fail(GenerationError.make({ reason: "busy", detail: "busy" })),
    enrichmentSettings: Effect.fail(HouseholdError.make({ reason: "offline", detail: "offline" })),
    updateEnrichmentSettings: () =>
      Effect.fail(HouseholdError.make({ reason: "offline", detail: "offline" })),
    regenerateEnrichment: () => Effect.void,
    signIn: Effect.void,
    signOut: Effect.void,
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

test("fresh identities are version 4 UUIDs", async () => {
  const id = await fresh.pipe(Random.withSeed(1), Effect.runPromise);
  expect(id).toMatch(uuidV4);
});

test("journal actions mint fresh identities and omit absent labels", async () => {
  sent.length = 0;
  await perform({ _tag: "AddItem", item: null, name: "Mléko", unit: "l", amount: 1 });
  await perform({ _tag: "AddItem", item: "milk", name: "Mléko", unit: "l", amount: 1 });
  await perform({ _tag: "Buy", item: "milk", unit: "l", amount: 1, label: null });
  await perform({ _tag: "Plan", recipe: "r1" });
  const [added, existing, bought, planned] = sent;
  expect(added).toMatchObject({ kind: "add", name: "Mléko" });
  expect(added?.kind === "add" && added.item).not.toBe("milk");
  expect(existing).toMatchObject({ kind: "add", item: "milk" });
  expect(bought).toMatchObject({ kind: "buy", item: "milk", amount: 1 });
  expect(bought !== undefined && "label" in bought).toBe(false);
  expect(planned).toMatchObject({ kind: "plan", recipe: "r1", multiplier: 1 });
});

test("recipes send only changed fields and give new ingredients item identities", async () => {
  sent.length = 0;
  await perform({
    _tag: "SaveRecipe",
    recipe: "r1",
    base: "v1",
    name: null,
    photo: "photo-1",
    ingredients: [{ item: "", name: "Brambory", unit: "kg", amount: 1 }],
  });
  const [recipe] = sent;
  expect(recipe).toMatchObject({ kind: "recipe", recipe: "r1", base: "v1", photo: "photo-1" });
  expect(recipe !== undefined && "name" in recipe).toBe(false);
  expect(recipe?.kind === "recipe" && recipe.ingredients?.[0]?.item).toMatch(uuid);
});

test("new ingredients named alike share one fresh item", async () => {
  sent.length = 0;
  await perform({
    _tag: "SaveRecipe",
    recipe: "r1",
    base: "v1",
    name: null,
    photo: null,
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

test("item photos reach the recorded intent and stay out when none was chosen", async () => {
  sent.length = 0;
  await perform({
    _tag: "AddItem",
    item: null,
    name: "Jogurt",
    unit: "",
    amount: null,
    itemPhoto: "photo-2",
  });
  await perform({
    _tag: "SaveRecipe",
    recipe: "r1",
    base: "v1",
    name: null,
    photo: null,
    ingredients: [
      {
        item: "",
        name: "Vejce",
        unit: "",
        amount: null,
        itemPhoto: "photo-3",
        commonPacks: [{ amount: 10, unit: "ks" }],
      },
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
    itemPhoto: "photo-2",
  });
  expect(recipe).toEqual({
    kind: "recipe",
    recipe: "r1",
    base: "v1",
    ingredients: [
      {
        item: expect.stringMatching(uuid),
        name: "Vejce",
        unit: "",
        amount: null,
        itemPhoto: "photo-3",
        commonPacks: [{ amount: 10, unit: "ks" }],
      },
      { item: "milk", name: "Mléko", unit: "l", amount: 1 },
    ],
  });
});

test("refusals become messages the view explains", async () => {
  expect(await perform({ _tag: "Record", intent: { kind: "join" } })).toEqual(
    AppMessage.FailedAction({ action: "Record", reason: "stale", detail: "no household" }),
  );
  expect(await perform({ _tag: "LoadMembers" })).toEqual(
    AppMessage.FailedAction({ action: "LoadMembers", reason: "offline", detail: "offline" }),
  );
});

const previous = {
  recipe: "r1",
  base: "opening",
  name: "Polévka",
  preview: "",
  photo: "",
  lookup: null,
  creating: null,
  suppressFocus: null,
  // The earlier save explicitly created this staged item.
  fresh: [{ id: "1", name: "Sůl", photo: "", preview: "", commonPacks: [] }],
  nextFresh: 2,
  ingredients: [{ item: "1", fresh: true, name: "Sůl", amount: "1", unit: "g", toTaste: false }],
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
      photo: null,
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

test("a competing rename keeps the earlier base for conflict detection", async () => {
  sent.length = 0;
  await perform(
    {
      _tag: "SaveRecipe",
      recipe: "r1",
      base: "opening",
      name: "Guláš",
      photo: null,
      ingredients: null,
    },
    { membership: "me", previous: { ...previous, name: "Vývar" } },
  );
  expect(sent).toMatchObject([{ base: "opening", name: "Guláš" }]);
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
  expect(await perform({ _tag: "Record", intent: { kind: "join" } }, origin)).toEqual(
    AppMessage.FailedEdit({ origin }),
  );
  expect(sent).toEqual([]);
});
