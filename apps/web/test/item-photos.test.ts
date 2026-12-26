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
import { Action, RecipeImageAction } from "../src/app/messages";
import type { ClientState } from "../src/household";
import { projection } from "../src/present";
import { load } from "./etsx";
import { op, ready } from "./fixtures";

const { components } = await load();
const { Msg } = await import("../src/app/messages");
const { Perform, RequestRecipeImage } = await import("../src/app/perform");
const { RevealNext, RevealOption } = await import("../src/ui/reveal.etsx");

const TestAction = Schema.Union([Action, RecipeImageAction]);
const sameAction = Schema.toEquivalence(TestAction);
const sentAction = Schema.decodeUnknownOption(Schema.Struct({ action: TestAction }));

const run = (effect: Effect.Effect<void, never, Scope.Scope>) =>
  effect.pipe(Effect.scoped, Effect.runPromise);
const button = (name: string) => HtmlLocator.role("button", { name });
const textbox = (name: string) => HtmlLocator.role("textbox", { name });
const combobox = (name: string) => HtmlLocator.role("combobox", { name });
const radio = (name: string) => HtmlLocator.role("radio", { name });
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
      s.click(button("Nákup"));
    }
    return s;
  });
type Scene = Effect.Success<ReturnType<typeof open>>;

const performed = (s: Scene, action: typeof TestAction.Type) => {
  const command = action._tag === "RegenerateRecipeImage" ? RequestRecipeImage : Perform;
  s.expectHas(command);
  const sent = Option.getOrUndefined(sentAction(s.pending.at(-1)?.command.args));
  if (sent === undefined || !sameAction(sent.action, action)) {
    throw new Error(`Expected ${action._tag} as sent, got ${sent?.action._tag ?? "nothing"}`);
  }
  s.resolve(
    command,
    action._tag === "RegenerateRecipeImage"
      ? Msg.RecipeImageResult({ recipe: action.recipe, failure: null })
      : Msg.SucceededAction({ action: action._tag }),
  );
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
      .click(button("Kuchařka"))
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

  test("enrichment hero image supports Adjust (with exact SHA) and Regenerate (without SHA), instructions trim/max/omit, pending, queued and live refresh", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* openRecipeDetail;
          s.click(button("Upravit"));
          s.subscription(
            "enrichment",
            Msg.ChangedEnrichment({
              manifest: enrichmentManifest,
              blobs: { [milkSha]: "blob:milk-icon", [recipeSha]: "blob:recipe-hero" },
            }),
          );

          const editor = dialog("Upravit recept");
          s.click(Locator.inside(editor, button("Upravit obrázek")));
          const imageDialog = dialog("Obrázek receptu");
          s.expect(Locator.inside(imageDialog, radio("Upravit obrázek"))).toBeChecked();
          s.expect(Locator.inside(imageDialog, radio("Přegenerovat obrázek"))).toBeChecked(false);

          // Over 500 characters after trim is rejected inline without sending.
          const instructions = Locator.inside(imageDialog, textbox("Pokyny (nepovinné)"));
          s.type(instructions, Str.repeat(501)("x"));
          s.click(Locator.inside(imageDialog, button("Upravit obrázek")));
          s.expect(
            Locator.inside(imageDialog, Locator.text("Pokyny mohou mít nejvýše 500 znaků.")),
          ).toExist();
          s.expectNone();

          // Adjust trims instructions and sends the exact displayed hero SHA.
          s.type(instructions, "   víc malin a javorového sirupu   ");
          s.click(Locator.inside(imageDialog, button("Upravit obrázek")));
          s.expect(Locator.inside(imageDialog, button("Odesílám…"))).toBeDisabled();
          s.expect(Locator.inside(editor, button("Odesílám…"))).toBeDisabled();
          performed(s, {
            _tag: "RegenerateRecipeImage",
            recipe: "r1",
            instructions: "víc malin a javorového sirupu",
            referenceSha256: recipeSha,
          });

          // Accepted request closes dialog and displays queued status until a new SHA arrives.
          s.expect(imageDialog).toBeAbsent();
          s.expect(Locator.inside(editor, Locator.text("Nový obrázek je ve frontě."))).toExist();

          // Unrelated enrichment update with same recipe SHA keeps queued indicator visible.
          s.subscription(
            "enrichment",
            Msg.ChangedEnrichment({
              manifest: { ...enrichmentManifest, revision: 4 },
              blobs: { [milkSha]: "blob:milk-icon", [recipeSha]: "blob:recipe-hero" },
            }),
          );
          s.expect(Locator.inside(editor, Locator.text("Nový obrázek je ve frontě."))).toExist();

          // New hero SHA clears queued indicator automatically.
          const nextSha = Str.repeat(64)("f");
          const updatedManifest: EnrichmentManifest = {
            ...enrichmentManifest,
            revision: 5,
            concepts: {
              ...enrichmentManifest.concepts,
              "c-recipe": {
                id: "c-recipe",
                kind: "recipe",
                slug: "livance",
                variants: {
                  hero: { sha256: nextSha, contentType: "image/webp", width: 1200, height: 800 },
                },
              },
            },
          };
          s.subscription(
            "enrichment",
            Msg.ChangedEnrichment({
              manifest: updatedManifest,
              blobs: { [milkSha]: "blob:milk-icon", [nextSha]: "blob:recipe-hero-2" },
            }),
          );
          s.expect(Locator.inside(editor, Locator.text("Nový obrázek je ve frontě."))).toBeAbsent();

          // Switching to Regenerate omits referenceSha256 and omits blank instructions.
          s.click(Locator.inside(editor, button("Upravit obrázek")));
          s.click(Locator.inside(imageDialog, radio("Přegenerovat obrázek")));
          s.expect(Locator.inside(imageDialog, radio("Přegenerovat obrázek"))).toBeChecked();
          s.type(Locator.inside(imageDialog, textbox("Pokyny (nepovinné)")), "   ");
          s.click(Locator.inside(imageDialog, button("Přegenerovat obrázek")));
          performed(s, {
            _tag: "RegenerateRecipeImage",
            recipe: "r1",
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("profile fallback uses fallback SHA for Adjust, while legacy photo allows Regenerate only and failure preserves instructions", () =>
    expect(
      run(
        Effect.gen(function* () {
          const profileSha = Str.repeat(64)("9");
          const s = yield* openRecipeDetail;
          s.click(button("Upravit"));
          const editor = dialog("Upravit recept");

          // Legacy photo displayed initially -> Regenerate only, no Adjust radio option.
          s.click(Locator.inside(editor, button("Přegenerovat obrázek")));
          const imageDialog = dialog("Obrázek receptu");
          s.expect(Locator.inside(imageDialog, radio("Upravit obrázek"))).toBeAbsent();
          s.type(Locator.inside(imageDialog, textbox("Pokyny (nepovinné)")), "teplé světlo");
          s.click(Locator.inside(imageDialog, button("Přegenerovat obrázek")));
          s.expectHas(RequestRecipeImage);
          const sent = Option.getOrUndefined(sentAction(s.pending.at(-1)?.command.args));
          expect(sent?.action).toEqual({
            _tag: "RegenerateRecipeImage",
            recipe: "r1",
            instructions: "teplé světlo",
          });
          // Failure keeps dialog open, shows contextual error (not email error) and preserves instructions.
          s.resolve(
            RequestRecipeImage,
            Msg.RecipeImageResult({ recipe: "r1", failure: "invalid" }),
          );
          s.expect(
            Locator.inside(
              imageDialog,
              Locator.text("Obrázek se mezitím změnil nebo požadavek není platný."),
            ),
          ).toExist();
          s.expect(Locator.inside(imageDialog, textbox("Pokyny (nepovinné)"))).toHaveValue(
            "teplé světlo",
          );
          s.click(Locator.inside(imageDialog, button("Zrušit")));
          s.expect(imageDialog).toBeAbsent();

          // Enrichment manifest with profile fallback (no hero) and cached blob -> Adjust sends profile SHA.
          const profileOnlyManifest: EnrichmentManifest = {
            ...enrichmentManifest,
            revision: 6,
            concepts: {
              ...enrichmentManifest.concepts,
              "c-recipe": {
                id: "c-recipe",
                kind: "recipe",
                slug: "livance",
                variants: {
                  profile: {
                    sha256: profileSha,
                    contentType: "image/webp",
                    width: 768,
                    height: 768,
                  },
                },
              },
            },
          };
          // Without cached blob, legacy photo is still displayed -> Regenerate only!
          s.subscription(
            "enrichment",
            Msg.ChangedEnrichment({ manifest: profileOnlyManifest, blobs: {} }),
          );
          s.expect(Locator.inside(editor, button("Přegenerovat obrázek"))).toExist();

          // Once profile blob is cached and displayed, Adjust sends profileSha.
          s.subscription(
            "enrichment",
            Msg.ChangedEnrichment({
              manifest: profileOnlyManifest,
              blobs: { [profileSha]: "blob:recipe-profile" },
            }),
          );
          s.click(Locator.inside(editor, button("Upravit obrázek")));
          s.click(Locator.inside(imageDialog, button("Upravit obrázek")));
          performed(s, {
            _tag: "RegenerateRecipeImage",
            recipe: "r1",
            referenceSha256: profileSha,
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("offline disables image submission and failures after closing editor surface via notice", () =>
    expect(
      run(
        Effect.gen(function* () {
          const offlineState: ClientState = { ...ready([milk, recipe]), offline: true };
          const s = yield* open(offlineState);
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.click(button("Kuchařka")).click(button("Lívance")).click(button("Upravit"));
          const editor = dialog("Upravit recept");
          s.click(Locator.inside(editor, button("Přegenerovat obrázek")));
          const imageDialog = dialog("Obrázek receptu");
          s.expect(
            Locator.inside(
              imageDialog,
              Locator.text("Změna obrázku vyžaduje připojení k serveru."),
            ),
          ).toExist();
          s.expect(Locator.inside(imageDialog, button("Přegenerovat obrázek"))).toBeDisabled();
          s.click(Locator.inside(imageDialog, button("Zrušit")));

          // Online request whose failure returns after closing recipe editor surfaces a notice.
          s.subscription("client", Msg.ChangedClient({ state: ready([milk, recipe]) }));
          s.click(Locator.inside(editor, button("Přegenerovat obrázek")));
          s.click(Locator.inside(imageDialog, button("Přegenerovat obrázek")));
          s.expectHas(RequestRecipeImage);
          s.click(Locator.inside(imageDialog, button("Zrušit")));
          s.click(Locator.inside(editor, button("Zavřít")));
          s.resolve(
            RequestRecipeImage,
            Msg.RecipeImageResult({ recipe: "r1", failure: "rejected" }),
          );
          s.expect(
            Locator.text("Požadavek na obrázek se nepodařilo odeslat. Zkuste to znovu."),
          ).toExist();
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
