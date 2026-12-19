import { describe, expect, test } from "bun:test";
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
import { ingredientSuggestions } from "../src/new-ingredient";
import { projection } from "../src/present";
import { load } from "./etsx";
import { op, ready } from "./fixtures";

const { components } = await load();
const { Msg } = await import("../src/app/messages");
const { Perform } = await import("../src/app/perform");
const { RevealNext, RevealOption } = await import("../src/ui/reveal.etsx");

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

describe("ingredient suggestions", () => {
  const catalog = new Map([
    ["1", "Mléko"],
    ["bread", "Chléb"],
  ]);

  test("combines household and other-row draft names without duplicates or add button", () => {
    const all = ingredientSuggestions({
      text: "",
      catalog,
      draftNames: ["  Koriandr ", "KORIANDR", "mléko", " "],
    });
    expect(all).toEqual([
      { item: "bread", name: "Chléb" },
      { item: "", name: "Koriandr" },
      { item: "1", name: "Mléko" },
    ]);
    expect(ingredientSuggestions({ text: "Kmín", catalog, draftNames: ["Koriandr"] })).toEqual([]);
  });

  test("matches translated aliases across locales without offering a duplicate", () => {
    const aliases = new Map<string, ReadonlyArray<string>>([
      ["1", ["Mléko", "Молоко"]],
      ["bread", ["Chléb", "Хліб"]],
    ]);
    expect(
      ingredientSuggestions({
        text: "Молоко",
        catalog,
        draftNames: ["Молоко", "Кріп"],
        aliases,
      }),
    ).toEqual([{ item: "1", name: "Mléko" }]);
    expect(ingredientSuggestions({ text: "Мол", catalog, aliases })).toEqual([
      { item: "1", name: "Mléko" },
    ]);
  });
});

describe("direct new ingredient entry", () => {
  test("typing an unknown name shows no add option or modal and saves it directly with the recipe", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.click(button("Plán")).click(button("+ Nový recept"));
          s.type(textbox("Název jídla"), "Salát");
          s.type(combobox("Surovina"), "  Koriandr ");
          s.expect(HtmlLocator.role("listbox", { name: "Položky domácnosti" })).toBeAbsent();
          s.expect(dialog("Nová surovina")).toBeAbsent();
          s.type(textbox("Množství"), "10").type(combobox("Jednotka"), "g");
          s.expectMount(RevealOption({ key: "unit-0-options" }));
          // Adding a second row suggests the new name typed on row 1.
          s.click(button("+ Další surovina"));
          const second = Locator.attr("id", "ingredient-1-input");
          s.type(second, "kor");
          s.expectMount(RevealOption({ key: "ingredient-1-options" }));
          s.click(option("Koriandr Nová"));
          s.click(button("Uložit recept"));
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "",
            base: "",
            name: "Salát",
            photo: null,
            ingredients: [
              { item: "", name: "Koriandr", unit: "g", amount: 10 },
              { item: "", name: "Koriandr", unit: "", amount: null },
            ],
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("typing an existing household name without picking resolves to that item and shows its photo", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.click(button("Plán")).click(button("+ Nový recept"));
          s.type(textbox("Název jídla"), "Kaše");
          s.type(combobox("Surovina"), "mleko");
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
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

  test("typing a translated alias without picking resolves to the household item and shows its illustration", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          const sha256 = Str.repeat(64)("a");
          s.subscription(
            "enrichment",
            Msg.ChangedEnrichment({
              manifest: {
                revision: 1,
                locales: ["cs", "uk"],
                entities: {
                  "ingredient:milk": {
                    conceptId: "concept-milk",
                    source: "auto",
                    status: "ready",
                    sharedCount: 1,
                  },
                },
                concepts: {
                  "concept-milk": {
                    id: "concept-milk",
                    kind: "ingredient",
                    slug: "milk",
                    variants: {
                      icon: {
                        sha256,
                        contentType: "image/webp",
                        width: 128,
                        height: 128,
                      },
                    },
                  },
                },
                translations: {
                  "ingredient:milk": { uk: "Молоко" },
                },
              },
              blobs: { [sha256]: "blob:milk-icon" },
            }),
          );
          s.click(button("Plán")).click(button("+ Nový recept"));
          s.type(textbox("Název jídla"), "Kaše");
          s.type(combobox("Surovina"), "Молоко");
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.expect(option("Mléko")).toExist();
          s.expect(Locator.inside(dialog("Nový recept"), Locator.tag("img"))).toHaveAttribute(
            "src",
            "blob:milk-icon",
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

  test("reuses a household item added concurrently before save and rejects overlong names", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([]));
          s.click(button("Plán")).click(button("+ Nový recept"));
          s.type(textbox("Název jídla"), "Salát");
          s.type(combobox("Surovina"), Str.repeat(257)("a"));
          s.click(button("Uložit recept"));
          s.expect(Locator.text("Název může mít nejvýš 256 znaků.")).toExist();
          s.expectNone();

          s.type(combobox("Surovina"), "Koriandr");
          // Another device adds Koriandr to the household before this recipe saves.
          s.subscription(
            "client",
            Msg.ChangedClient({
              state: ready([
                op({ kind: "add", item: "remote-cor", name: "Koriandr", unit: "", amount: null }),
              ]),
            }),
          );
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.click(button("Uložit recept"));
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "",
            base: "",
            name: "Salát",
            photo: null,
            ingredients: [{ item: "remote-cor", name: "Koriandr", unit: "", amount: null }],
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("removing a typed new ingredient row prevents it from being created on save", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.click(button("Plán")).click(button("+ Nový recept"));
          s.type(textbox("Název jídla"), "Kaše");
          s.type(combobox("Surovina"), "Koriandr");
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
});
