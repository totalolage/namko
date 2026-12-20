import { describe, expect, test } from "bun:test";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Str from "effect/String";
import type { EnrichmentManifest } from "../../../packages/core/src/enrichment";
import { smartLaunchTarget } from "../../../packages/core/src/home";
import { Action } from "../src/app/messages";
import type { ClientState } from "../src/household";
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
const dialog = (name: string) => HtmlLocator.role("dialog", { name });
const form = (name: string) => HtmlLocator.role("form", { name });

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
  if (sent === undefined || !sameAction(sent.action, action)) {
    throw new Error(`Expected ${action._tag} as sent, got ${sent?.action._tag ?? "nothing"}`);
  }
  s.resolve(Perform, Msg.SucceededAction({ action: action._tag }));
};

const milk = op({
  kind: "add",
  item: "milk",
  name: "Mléko",
  unit: "l",
  amount: 3,
  itemPhoto: "m1",
});
const recipe = op({
  kind: "recipe",
  recipe: "r1",
  base: "",
  name: "Lívance",
  photo: "cover-1",
  ingredients: [{ item: "milk", name: "Mléko", unit: "l", amount: 1 }],
});

const milkSha = Str.repeat(64)("b");
const recipeSha = Str.repeat(64)("c");
const enrichmentManifest: EnrichmentManifest = {
  revision: 3,
  locales: ["cs", "uk"],
  entities: {
    "ingredient:milk": {
      conceptId: "c-milk",
      source: "auto",
      status: "ready",
      sharedCount: 1,
    },
    "recipe:r1": {
      conceptId: "c-recipe",
      source: "auto",
      status: "ready",
      sharedCount: 1,
    },
  },
  concepts: {
    "c-milk": {
      id: "c-milk",
      kind: "ingredient",
      slug: "milk",
      variants: {
        icon: { sha256: milkSha, contentType: "image/webp", width: 128, height: 128 },
      },
    },
    "c-recipe": {
      id: "c-recipe",
      kind: "recipe",
      slug: "livance",
      variants: {
        hero: { sha256: recipeSha, contentType: "image/webp", width: 1200, height: 800 },
      },
    },
  },
  translations: {
    "ingredient:milk": { cs: "Mléko", uk: "Молоко" },
  },
};

describe("recipe and ingredient read-only images", () => {
  const openRecipeDetail = Effect.map(open(ready([milk, recipe])), (s) =>
    s
      .expectMount(RevealNext({ key: "milk/l/1/0" }))
      .click(button("Plán"))
      .click(button("Lívance")),
  );

  test("recipe detail and editor display existing recipe and ingredient photos without manual photo controls", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* openRecipeDetail;
          const ingredients = HtmlLocator.role("list", { name: "Suroviny" });
          s.expect(Locator.inside(ingredients, Locator.tag("img"))).toHaveAttribute(
            "src",
            "/api/photos/m1",
          );
          s.expect(button("Přegenerovat ilustraci")).toBeAbsent();

          s.click(button("Upravit"));
          const editor = dialog("Upravit recept");
          s.expect(Locator.inside(editor, Locator.attr("src", "/api/photos/cover-1"))).toExist();
          s.expect(Locator.inside(editor, Locator.attr("src", "/api/photos/m1"))).toExist();
          s.expect(button("Přidat fotku jídla")).toBeAbsent();
          s.expect(button("Změnit fotku jídla")).toBeAbsent();
          s.expect(button("Změnit fotku suroviny Mléko")).toBeAbsent();
          s.expect(button("Přidat fotku suroviny Mléko")).toBeAbsent();

          s.click(button("Zavřít"));
          s.expectNone();
        }),
      ),
    ).resolves.toBeUndefined());

  test("recipe editor updates cover and ingredient images live when automatic enrichment arrives", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* openRecipeDetail;
          s.click(button("Upravit"));
          const editor = dialog("Upravit recept");
          s.expect(Locator.inside(editor, Locator.attr("src", "/api/photos/cover-1"))).toExist();
          s.expect(Locator.inside(editor, Locator.attr("src", "/api/photos/m1"))).toExist();

          s.subscription(
            "enrichment",
            Msg.ChangedEnrichment({
              manifest: enrichmentManifest,
              blobs: { [milkSha]: "blob:milk-icon", [recipeSha]: "blob:recipe-hero" },
            }),
          );
          s.expect(Locator.inside(editor, Locator.attr("src", "blob:recipe-hero"))).toExist();
          s.expect(Locator.inside(editor, Locator.attr("src", "blob:milk-icon"))).toExist();

          // Editing recipe name saves only the name without touching photo fields.
          s.type(textbox("Název jídla"), "Nové lívance").click(button("Zavřít"));
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "r1",
            base: recipe.id,
            name: "Nové lívance",
            ingredients: null,
          });
        }),
      ),
    ).resolves.toBeUndefined());
});

describe("shopping item read-only images", () => {
  test("list rows, add draft and row editor display legacy and enrichment images without manual photo buttons", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));

          const rows = HtmlLocator.role("list", { name: "Zbývá koupit" });
          s.expect(Locator.inside(rows, Locator.tag("img"))).toHaveAttribute(
            "src",
            "/api/photos/m1",
          );

          const addForm = form("Přidat položku");
          s.expect(Locator.inside(addForm, Locator.tag("img"))).toBeAbsent();
          s.expect(button("Přidat fotku položky")).toBeAbsent();

          const field = combobox("Položka");
          s.type(field, "mlé");
          s.expectMount(RevealOption({ key: "shopping-item-options" }));
          s.click(HtmlLocator.role("option", { name: "Mléko" }));
          s.expect(Locator.inside(addForm, Locator.tag("img"))).toHaveAttribute(
            "src",
            "/api/photos/m1",
          );
          s.expect(button("Změnit fotku položky Mléko")).toBeAbsent();

          // Typing an unknown name hides the preview cleanly.
          s.type(field, "Jogurt");
          s.expect(Locator.inside(addForm, Locator.tag("img"))).toBeAbsent();
          s.expect(button("Přidat fotku položky Jogurt")).toBeAbsent();

          // Enrichment icons override legacy photos across rows, draft (including aliases) and row editor.
          s.subscription(
            "enrichment",
            Msg.ChangedEnrichment({
              manifest: enrichmentManifest,
              blobs: { [milkSha]: "blob:milk-icon" },
            }),
          );
          s.expect(Locator.inside(rows, Locator.tag("img"))).toHaveAttribute(
            "src",
            "blob:milk-icon",
          );
          s.type(field, "Молоко");
          s.expectMount(RevealOption({ key: "shopping-item-options" }));
          s.expect(Locator.inside(addForm, Locator.tag("img"))).toHaveAttribute(
            "src",
            "blob:milk-icon",
          );

          s.click(button("Upravit Mléko"));
          const rowDialog = dialog("Mléko");
          s.expect(Locator.inside(rowDialog, Locator.tag("img"))).toHaveAttribute(
            "src",
            "blob:milk-icon",
          );
          s.expect(button("Změnit fotku položky Mléko")).toBeAbsent();
          s.type(Locator.inside(rowDialog, textbox("Množství")), "5").click(button("Zavřít"));
          performed(s, {
            _tag: "Record",
            intent: { kind: "set", item: "milk", unit: "l", amount: 5 },
          });
        }),
      ),
    ).resolves.toBeUndefined());
});
