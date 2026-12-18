import { describe, expect, test } from "bun:test";
import { Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Str from "effect/String";
import { smartLaunchTarget } from "../../../packages/core/src/home";
import { Action } from "../src/app/messages";
import type { ClientState } from "../src/household";
import {
  addPack,
  checkFreshName,
  freshNameError,
  ingredientSuggestions,
  withPendingPack,
} from "../src/new-ingredient";
import { projection } from "../src/present";
import { load } from "./etsx";
import { op, ready } from "./fixtures";

const { components } = await load();
const { Msg } = await import("../src/app/messages");
const { Perform } = await import("../src/app/perform");
const { RevealNext, RevealOption } = await import("../src/ui/reveal.etsx");
const { PhotoWork, ReleasePreview } = await import("../src/app/photo");

const sameAction = Schema.toEquivalence(Action);
const sentAction = Schema.decodeUnknownOption(Schema.Struct({ action: Action }));

const run = (effect: Effect.Effect<void, never, Scope.Scope>) =>
  effect.pipe(Effect.scoped, Effect.runPromise);
const button = (name: string) => HtmlLocator.role("button", { name });
const textbox = (name: string) => HtmlLocator.role("textbox", { name });
const combobox = (name: string) => HtmlLocator.role("combobox", { name });
const option = (name: string) => HtmlLocator.role("option", { name });
const dialog = (name: string) => HtmlLocator.role("dialog", { name });

const open = (state: ClientState) =>
  Effect.map(HtmlScene.make(components.App, {}), (s) => {
    s.subscription("client", Msg.ChangedClient({ state }));
    if (
      state.status === "ready" &&
      smartLaunchTarget({
        projection: projection(state.operations),
        membership: state.membership,
      }) === "home"
    ) {
      if (!state.offline) performed(s, { _tag: "LoadMembers" });
      s.click(button("Seznam"));
    }
    return s;
  });
type Scene = Effect.Success<ReturnType<typeof open>>;

const performed = (s: Scene, action: Action) => {
  s.expectHas(Perform);
  const sent = Option.getOrUndefined(sentAction(s.pending.at(-1)?.command.args));
  if (sent === undefined || !sameAction(sent.action, action))
    throw new Error(`Expected ${Bun.inspect(action)}, got ${Bun.inspect(sent?.action)}`);
  s.resolve(Perform, Msg.SucceededAction({ action: action._tag }));
};
const milk = op({
  kind: "add",
  item: "milk",
  name: "Mléko",
  unit: "l",
  amount: 2,
  itemPhoto: "m1",
});

describe("new-ingredient helpers", () => {
  const { units } = projection([]);
  const catalog = new Map([
    ["1", "Mléko"],
    ["bread", "Chléb"],
  ]);
  const fresh = [{ id: "1", name: "Koriandr" }];

  test("suggestions combine household and staged items without id collisions", () => {
    const all = ingredientSuggestions({ text: "", catalog, fresh });
    expect(all.create).toBeNull();
    expect(all.matches).toEqual([
      { item: "bread", name: "Chléb", fresh: false },
      { item: "1", name: "Koriandr", fresh: true },
      { item: "1", name: "Mléko", fresh: false },
    ]);
    expect(ingredientSuggestions({ text: "mleko", catalog, fresh }).create).toBeNull();
    expect(ingredientSuggestions({ text: "koriandr", catalog, fresh }).create).toBeNull();
    expect(ingredientSuggestions({ text: "  Kmín ", catalog, fresh }).create).toBe("Kmín");
  });

  test("suggestions match translated aliases across locales without offering a duplicate", () => {
    const aliases = new Map<string, ReadonlyArray<string>>([
      ["1", ["Mléko", "Молоко"]],
      ["bread", ["Chléb", "Хліб"]],
    ]);
    const found = ingredientSuggestions({ text: "Молоко", catalog, fresh, aliases });
    expect(found.create).toBeNull();
    expect(found.matches).toEqual([{ item: "1", name: "Mléko", fresh: false }]);
    const partial = ingredientSuggestions({ text: "Мол", catalog, fresh, aliases });
    expect(partial.matches).toEqual([{ item: "1", name: "Mléko", fresh: false }]);
  });

  test("fresh names refuse blanks, overlong text and duplicates in catalog or draft", () => {
    const check = checkFreshName({ catalog, fresh });
    expect(check("  ")).toEqual({ kind: "empty" });
    expect(freshNameError({ kind: "empty" })).toBe("Zadejte název suroviny.");
    expect(check(Str.repeat(257)("a"))).toEqual({ kind: "long" });
    expect(freshNameError({ kind: "long" })).toBe("Název může mít nejvýš 256 znaků.");
    expect(check("mleko")).toEqual({
      kind: "existing",
      item: "1",
      name: "Mléko",
      fresh: false,
    });
    expect(freshNameError({ kind: "existing", item: "1", name: "Mléko", fresh: false })).toBe(
      "„Mléko“ už v domácnosti je.",
    );
    expect(check("KORIANDR")).toEqual({
      kind: "existing",
      item: "1",
      name: "Koriandr",
      fresh: true,
    });
    expect(freshNameError({ kind: "existing", item: "1", name: "Koriandr", fresh: true })).toBe(
      "„Koriandr“ už je v tomto receptu jako nová surovina.",
    );
    expect(check("  Bazalka ")).toEqual({ kind: "ok", name: "Bazalka" });
    expect(freshNameError({ kind: "ok", name: "Bazalka" })).toBe("");
  });

  test("common packs validate positive amounts, resolve known units and reject duplicates", () => {
    expect(addPack({ amount: "1 000,5", unit: "g", units })([])).toEqual({
      ok: true,
      packs: [{ amount: 1000.5, unit: "g" }],
    });
    expect(addPack({ amount: "0", unit: "g", units })([])).toEqual({
      ok: false,
      error: "Velikost balení musí být kladné číslo.",
    });
    expect(addPack({ amount: "500", unit: " ", units })([])).toEqual({
      ok: false,
      error: "Zadejte jednotku balení.",
    });
    const first = addPack({ amount: "500", unit: "gramů", units })([]);
    expect(first).toEqual({ ok: true, packs: [{ amount: 500, unit: "g" }] });
    if (!first.ok) throw new Error("Expected first pack");
    expect(addPack({ amount: "500", unit: "g", units })(first.packs)).toEqual({
      ok: false,
      error: "Toto balení už je v seznamu.",
    });
    expect(withPendingPack({ amount: "", unit: " ", units })(first.packs)).toEqual(first);
    expect(withPendingPack({ amount: "1", unit: "", units })(first.packs)).toEqual({
      ok: false,
      error: "Zadejte jednotku balení.",
    });
  });
});

describe("new ingredient modal flow", () => {
  test("refining to an existing household name blocks duplicate creation and offers selecting it", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.click(button("Plán")).click(button("+ Nový recept"));
          s.type(textbox("Název jídla"), "Kaše");
          s.type(combobox("Surovina"), "ml");
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.click(option("+ Nová surovina „ml“"));
          const modal = dialog("Nová surovina");
          // Generate a photo, then refine name to an existing item: picking existing frees preview and never overwrites.
          s.click(Locator.inside(modal, button("Přidat fotku suroviny ml")));
          s.click(Locator.inside(dialog("Fotka suroviny"), button("Vygenerovat obrázek")));
          s.click(Locator.inside(dialog("Fotka suroviny"), button("Odeslat a vygenerovat")));
          s.resolve(
            PhotoWork,
            Msg.UploadedPhoto({ attached: false, photo: "p-unused", preview: "blob:unused" }),
          );
          s.type(Locator.inside(modal, textbox("Název")), "mleko");
          s.expect(Locator.inside(modal, Locator.text("„Mléko“ už v domácnosti je."))).toExist();
          s.expect(Locator.inside(modal, button("Přidat surovinu"))).toBeDisabled();
          s.click(Locator.inside(modal, button("Použít „Mléko“")));
          s.expectHas(ReleasePreview);
          s.resolve(ReleasePreview, Component.noop);
          s.expect(modal).toBeAbsent();
          // Restored focus after picking existing from the modal must not reopen the listbox.
          s.focus(combobox("Surovina"));
          s.expect(HtmlLocator.role("listbox", { name: "Položky domácnosti" })).toBeAbsent();
          s.expect(combobox("Surovina")).toHaveValue("Mléko");
          s.expect(Locator.inside(dialog("Nový recept"), Locator.tag("img"))).toHaveAttribute(
            "src",
            "/api/photos/m1",
          );
          s.click(button("Uložit recept"));
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "",
            base: "",
            name: "Kaše",
            photo: null,
            ingredients: [{ item: "milk", name: "Mléko", unit: "", amount: null }],
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("pack errors, removals and unit combobox work inside the responsive modal", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([]));
          s.click(button("Plán")).click(button("+ Nový recept"));
          s.type(textbox("Název jídla"), "Polévka");
          s.type(combobox("Surovina"), "Mrkev");
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.click(option("+ Nová surovina „Mrkev“"));
          const modal = dialog("Nová surovina");
          const size = Locator.inside(modal, textbox("Velikost balení"));
          const unit = Locator.inside(modal, combobox("Jednotka balení"));
          s.type(size, "0").click(Locator.inside(modal, button("+ Přidat balení")));
          s.expect(
            Locator.inside(modal, Locator.text("Velikost balení musí být kladné číslo.")),
          ).toExist();
          s.type(size, "500").focus(unit);
          s.expectMount(RevealOption({ key: "new-ingredient-pack-unit-options" }));
          s.type(unit, "gram").click(option("gram g · 1\u00a0000 mg"));
          s.click(Locator.inside(modal, button("+ Přidat balení")));
          s.expect(Locator.inside(modal, Locator.text("500 g"))).toExist();
          // Duplicate pack is rejected.
          s.type(size, "500").type(unit, "g");
          s.expectMount(RevealOption({ key: "new-ingredient-pack-unit-options" }));
          s.click(Locator.inside(modal, button("+ Přidat balení")));
          s.expect(Locator.inside(modal, Locator.text("Toto balení už je v seznamu."))).toExist();
          // Removing the pack and submitting a pending pack works.
          s.click(Locator.inside(modal, button("Odebrat balení 500 g")));
          s.type(size, "1").type(unit, "kg");
          s.expectMount(RevealOption({ key: "new-ingredient-pack-unit-options" }));
          s.click(Locator.inside(modal, button("Přidat surovinu")));
          s.click(button("Uložit recept"));
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "",
            base: "",
            name: "Polévka",
            photo: null,
            ingredients: [
              {
                item: "",
                name: "Mrkev",
                unit: "",
                amount: null,
                commonPacks: [{ amount: 1, unit: "kg" }],
              },
            ],
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("a staged new ingredient can be reused on another row and introduces photo and packs once", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([]));
          s.click(button("Plán")).click(button("+ Nový recept"));
          s.type(textbox("Název jídla"), "Salát");
          s.type(combobox("Surovina"), "Koriandr");
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.click(option("+ Nová surovina „Koriandr“"));
          const modal = dialog("Nová surovina");
          s.click(Locator.inside(modal, button("Přidat fotku suroviny Koriandr")));
          s.click(Locator.inside(dialog("Fotka suroviny"), button("Vygenerovat obrázek")));
          s.click(Locator.inside(dialog("Fotka suroviny"), button("Odeslat a vygenerovat")));
          s.resolve(
            PhotoWork,
            Msg.UploadedPhoto({ attached: false, photo: "cor-1", preview: "blob:cor" }),
          );
          s.type(Locator.inside(modal, textbox("Velikost balení")), "1").type(
            Locator.inside(modal, combobox("Jednotka balení")),
            "svazek",
          );
          s.expectMount(RevealOption({ key: "new-ingredient-pack-unit-options" }));
          s.click(Locator.inside(modal, button("Přidat surovinu")));
          s.type(textbox("Množství"), "10").type(combobox("Jednotka"), "g");
          s.expectMount(RevealOption({ key: "unit-0-options" }));
          // Add a second row and pick the staged item from floating suggestions.
          s.click(button("+ Další surovina"));
          const second = Locator.attr("id", "ingredient-1-input");
          s.type(second, "kor");
          s.expectMount(RevealOption({ key: "ingredient-1-options" }));
          s.click(option("Koriandr Nová"));
          s.click(button("Uložit recept"));
          s.expectHas(ReleasePreview);
          s.resolve(ReleasePreview, Component.noop);
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "",
            base: "",
            name: "Salát",
            photo: null,
            ingredients: [
              {
                item: "",
                name: "Koriandr",
                unit: "g",
                amount: 10,
                itemPhoto: "cor-1",
                commonPacks: [{ amount: 1, unit: "svazek" }],
              },
              { item: "", name: "Koriandr", unit: "", amount: null },
            ],
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("blocks saving a staged ingredient if the same name arrived in the household catalog", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([]));
          s.click(button("Plán")).click(button("+ Nový recept"));
          s.type(textbox("Název jídla"), "Salát");
          s.type(combobox("Surovina"), "Koriandr");
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.click(option("+ Nová surovina „Koriandr“"));
          s.click(Locator.inside(dialog("Nová surovina"), button("Přidat surovinu")));
          // Another device adds Koriandr to the household before this recipe saves.
          s.subscription(
            "client",
            Msg.ChangedClient({
              state: ready([
                op({ kind: "add", item: "remote-cor", name: "Koriandr", unit: "", amount: null }),
              ]),
            }),
          );
          s.click(button("Uložit recept"));
          s.expect(Locator.text("„Koriandr“ už v domácnosti je.")).toExist();
          s.expectNone();
        }),
      ),
    ).resolves.toBeUndefined());

  test("removing a staged new ingredient row prevents it from being created on save", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.click(button("Plán")).click(button("+ Nový recept"));
          s.type(textbox("Název jídla"), "Kaše");
          s.type(combobox("Surovina"), "Koriandr");
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.click(option("+ Nová surovina „Koriandr“"));
          s.click(Locator.inside(dialog("Nová surovina"), button("Přidat surovinu")));
          s.click(button("Odebrat surovinu Koriandr"));
          s.click(button("Uložit recept"));
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "",
            base: "",
            name: "Kaše",
            photo: null,
            ingredients: [],
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("cancelling the new ingredient modal suppresses restored-focus reopen until clicked", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.click(button("Plán")).click(button("+ Nový recept"));
          const ingredient = combobox("Surovina");
          s.type(ingredient, "Koriandr");
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.click(option("+ Nová surovina „Koriandr“"));
          const modal = dialog("Nová surovina");
          s.click(Locator.inside(modal, button("Zrušit")));
          s.expect(modal).toBeAbsent();
          // Restored focus after cancel keeps the listbox closed.
          s.focus(ingredient);
          s.expect(HtmlLocator.role("listbox", { name: "Položky domácnosti" })).toBeAbsent();
          // An explicit click opens the listbox again.
          s.click(ingredient);
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.expect(HtmlLocator.role("listbox", { name: "Položky domácnosti" })).toExist();
        }),
      ),
    ).resolves.toBeUndefined());
});
