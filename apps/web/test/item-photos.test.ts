import { describe, expect, test } from "bun:test";
import { Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { smartLaunchTarget } from "../../../packages/core/src/home";
import { Action } from "../src/app/messages";
import type { ClientState } from "../src/household";
import { projection } from "../src/present";
import { load } from "./etsx";
import { op, ready } from "./fixtures";

const { components } = await load();
const { Msg } = await import("../src/app/messages");
const { EditDelay } = await import("../src/app/autosave");
const { Perform } = await import("../src/app/perform");
const { RevealNext, RevealOption } = await import("../src/ui/reveal.etsx");
const { PhotoOwner, PhotoSource, PhotoWork, ReleasePreview } = await import("../src/app/photo");

const sendsOnlyItemName =
  /pošle jen název položky, nejdřív službě OpenAI\..*pošle stejný název službě Google Gemini/;
const bottomDrawerClass = /\bbottom-0\b/;

const sameAction = Schema.toEquivalence(Action);
const sentAction = Schema.decodeUnknownOption(Schema.Struct({ action: Action }));
const sentOwner = Schema.decodeUnknownOption(Schema.Struct({ owner: Schema.optional(PhotoOwner) }));
const ownerOf = (s: Scene) =>
  Option.getOrUndefined(sentOwner(s.pending.at(-1)?.command.args))?.owner;
const sentSource = Schema.decodeUnknownOption(Schema.Struct({ source: PhotoSource }));

const run = (effect: Effect.Effect<void, never, Scope.Scope>) =>
  effect.pipe(Effect.scoped, Effect.runPromise);
const button = (name: string) => HtmlLocator.role("button", { name });
const textbox = (name: string) => HtmlLocator.role("textbox", { name });
const dialog = (name: string) => HtmlLocator.role("dialog", { name });
const image = (within: ReturnType<typeof button>) => Locator.inside(within, Locator.tag("img"));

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

/** The source the newest PhotoWork run was issued with. */
const photoSource = (s: Scene) => {
  s.expectHas(PhotoWork);
  return Option.getOrUndefined(sentSource(s.pending.at(-1)?.command.args))?.source;
};

/** Starts AI generation in the open photo dialog and resolves it with a stored preview. */
const upload = (s: Scene, input: { readonly dialog: string; readonly preview: string }) => {
  s.click(Locator.inside(dialog(input.dialog), button("Vygenerovat obrázek")));
  s.click(Locator.inside(dialog(input.dialog), button("Odeslat a vygenerovat")));
  if (photoSource(s)?._tag !== "Generated")
    throw new Error("Expected AI generation to start for the item");
  s.expect(dialog(input.dialog)).toBeAbsent();
  s.expect(Locator.text("Obrázek se generuje…")).toExist();
  const owner = ownerOf(s);
  s.resolve(
    PhotoWork,
    Msg.UploadedPhoto({
      attached: owner !== undefined,
      photo: input.preview,
      preview: `blob:${input.preview}`,
    }),
  );
  return owner;
};

const releases = (s: Scene) => {
  s.expectHas(ReleasePreview);
  s.resolve(ReleasePreview, Component.noop);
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
  ingredients: [{ item: "milk", name: "Mléko", unit: "l", amount: 1 }],
});

describe("ingredient photos", () => {
  const editRecipe = Effect.map(open(ready([milk, recipe])), (s) =>
    s
      .expectMount(RevealNext({ key: "milk/l/1/0" }))
      .click(button("Plán"))
      .click(button("Lívance")),
  );

  test("a recipe photo saves immediately while a name edit remains separate", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* editRecipe;
          s.click(button("Upravit")).type(textbox("Název jídla"), "Nové lívance");
          s.click(button("Přidat fotku jídla"));
          expect(upload(s, { dialog: "Fotka jídla", preview: "cover" })).toEqual({
            recipe: "r1",
            base: recipe.id,
          });
          s.click(button("Zavřít"));
          releases(s);
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "r1",
            base: recipe.id,
            name: "Nové lívance",
            photo: null,
            ingredients: null,
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("replacing a saved cover uses its latest version and cancel keeps the replacement", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* editRecipe;
          s.click(button("Upravit")).click(button("Přidat fotku jídla"));
          upload(s, { dialog: "Fotka jídla", preview: "first" });
          const first = op({ kind: "recipe", recipe: "r1", base: recipe.id, photo: "first" });
          s.subscription("client", Msg.ChangedClient({ state: ready([milk, recipe, first]) }));
          s.click(button("Změnit fotku jídla"));
          expect(upload(s, { dialog: "Fotka jídla", preview: "second" })).toEqual({
            recipe: "r1",
            base: first.id,
          });
          releases(s);
          const second = op({ kind: "recipe", recipe: "r1", base: first.id, photo: "second" });
          s.subscription(
            "client",
            Msg.ChangedClient({ state: ready([milk, recipe, first, second]) }),
          );
          s.click(button("Zavřít"));
          releases(s);
          s.expectNone();
          s.click(button("Upravit"));
          s.expect(image(button("Změnit fotku jídla"))).toHaveAttribute(
            "src",
            "/api/photos/second",
          );
        }),
      ),
    ).resolves.toBeUndefined());

  for (const timing of ["before", "after"]) {
    test(`a cover committed ${timing} cancellation becomes the next replacement's base`, () =>
      expect(
        run(
          Effect.gen(function* () {
            const s = yield* editRecipe;
            s.click(button("Upravit")).click(button("Přidat fotku jídla"));
            s.click(Locator.inside(dialog("Fotka jídla"), button("Vygenerovat obrázek")));
            s.click(Locator.inside(dialog("Fotka jídla"), button("Odeslat a vygenerovat")));
            const first = op({ kind: "recipe", recipe: "r1", base: recipe.id, photo: "first" });
            const publish = () =>
              s.subscription("client", Msg.ChangedClient({ state: ready([milk, recipe, first]) }));
            if (timing === "before") publish();
            s.click(button("Zrušit generování obrázku"));
            if (timing === "after") publish();
            const change = button("Změnit fotku jídla");
            s.expect(image(change)).toHaveAttribute("src", "/api/photos/first");
            s.click(change);
            expect(upload(s, { dialog: "Fotka jídla", preview: "next" })).toEqual({
              recipe: "r1",
              base: first.id,
            });
          }),
        ),
      ).resolves.toBeUndefined());
  }

  test("closing the chooser displays a remote cover received while it was open", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* editRecipe;
          s.click(button("Upravit")).click(button("Přidat fotku jídla"));
          const remote = op({ kind: "recipe", recipe: "r1", base: recipe.id, photo: "remote" });
          s.subscription("client", Msg.ChangedClient({ state: ready([milk, recipe, remote]) }));
          s.click(Locator.inside(dialog("Fotka jídla"), button("Zrušit")));
          s.expect(image(button("Změnit fotku jídla"))).toHaveAttribute(
            "src",
            "/api/photos/remote",
          );
        }),
      ),
    ).resolves.toBeUndefined());

  test("a remote cover change during selection keeps conflict detection on the original version", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* editRecipe;
          s.click(button("Upravit"));
          s.click(button("Přidat fotku jídla"));
          const remote = op({ kind: "recipe", recipe: "r1", base: recipe.id, photo: "remote" });
          s.subscription("client", Msg.ChangedClient({ state: ready([milk, recipe, remote]) }));
          expect(upload(s, { dialog: "Fotka jídla", preview: "local" })).toEqual({
            recipe: "r1",
            base: recipe.id,
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("recipe detail shows the household's item photos", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* editRecipe;
          const ingredients = HtmlLocator.role("list", { name: "Suroviny" });
          s.expect(Locator.inside(ingredients, Locator.tag("img"))).toHaveAttribute(
            "src",
            "/api/photos/m1",
          );
        }),
      ),
    ).resolves.toBeUndefined());

  test("existing ingredients keep a read-only catalog photo and cannot change it", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* editRecipe;
          s.click(button("Upravit"));
          const editor = dialog("Upravit recept");
          s.expect(Locator.inside(editor, Locator.tag("img"))).toHaveAttribute(
            "src",
            "/api/photos/m1",
          );
          s.expect(button("Změnit fotku suroviny Mléko")).toBeAbsent();
          s.expect(button("Přidat fotku suroviny Mléko")).toBeAbsent();
          // Closing without changes emits nothing and leaves the catalog untouched.
          s.click(button("Zavřít"));
          s.expectNone();
        }),
      ),
    ).resolves.toBeUndefined());

  test("a later recipe rename does not resend a created ingredient's photo", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* editRecipe;
          s.click(button("Upravit"));
          s.type(HtmlLocator.role("combobox", { name: "Surovina" }), "Vejce");
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.click(HtmlLocator.role("option", { name: "+ Nová surovina „Vejce“" }));
          const modal = dialog("Nová surovina");
          s.click(Locator.inside(modal, button("Přidat fotku suroviny Vejce")));
          upload(s, { dialog: "Fotka suroviny", preview: "p3" });
          s.click(Locator.inside(modal, button("Přidat surovinu")));
          s.resolve(EditDelay, Msg.EditPaused());
          const save = { _tag: "SaveRecipe", recipe: "r1", base: recipe.id, photo: null } as const;
          performed(s, {
            ...save,
            name: null,
            ingredients: [{ item: "", name: "Vejce", unit: "l", amount: 1, itemPhoto: "p3" }],
          });
          s.type(textbox("Název jídla"), "Nové lívance").resolve(EditDelay, Msg.EditPaused());
          performed(s, { ...save, name: "Nové lívance", ingredients: null });
        }),
      ),
    ).resolves.toBeUndefined());

  test("only a new ingredient can upload a photo and stages it until recipe save", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([]));
          s.click(button("Plán")).click(button("+ Nový recept"));
          s.type(textbox("Název jídla"), "Lívance");
          s.type(HtmlLocator.role("combobox", { name: "Surovina" }), "Vejce");
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.click(HtmlLocator.role("option", { name: "+ Nová surovina „Vejce“" }));
          const modal = dialog("Nová surovina");
          const add = Locator.inside(modal, button("Přidat fotku suroviny Vejce"));
          s.expect(add).toHaveAttribute("aria-haspopup", "dialog");
          s.click(add);
          s.expect(dialog("Fotka suroviny")).toExist();
          s.expect(dialog("Fotka suroviny")).toHaveAttribute("closedby", "any");
          s.expect(dialog("Fotka suroviny")).toHaveAttribute("class", bottomDrawerClass);
          upload(s, { dialog: "Fotka suroviny", preview: "p3" });
          s.expect(
            image(Locator.inside(modal, button("Změnit fotku suroviny Vejce"))),
          ).toHaveAttribute("src", "blob:p3");
          s.click(Locator.inside(modal, button("Přidat surovinu")));
          s.expect(modal).toBeAbsent();
          s.expectNone();
          // The staged photo previews read-only on the recipe row until save.
          s.expect(Locator.inside(dialog("Nový recept"), Locator.tag("img"))).toHaveAttribute(
            "src",
            "blob:p3",
          );
          s.click(button("Uložit recept"));
          releases(s);
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "",
            base: "",
            name: "Lívance",
            photo: null,
            ingredients: [{ item: "", name: "Vejce", unit: "", amount: null, itemPhoto: "p3" }],
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("an ingredient generation sends only the new item name and can be cancelled", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.click(button("Plán")).click(button("+ Nový recept"));
          s.type(textbox("Název jídla"), "Lívance");
          s.type(HtmlLocator.role("combobox", { name: "Surovina" }), "Koriandr");
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.click(HtmlLocator.role("option", { name: "+ Nová surovina „Koriandr“" }));
          const modal = dialog("Nová surovina");
          s.click(Locator.inside(modal, button("Přidat fotku suroviny Koriandr")));
          s.click(Locator.inside(dialog("Fotka suroviny"), button("Vygenerovat obrázek")));
          s.expect(dialog("Fotka suroviny")).toHaveText(sendsOnlyItemName);
          s.expectNone();
          s.click(button("Odeslat a vygenerovat"));
          expect(photoSource(s)).toEqual({
            _tag: "Generated",
            dish: { name: "Koriandr", ingredients: [], subject: "ingredient" },
          });
          s.expect(Locator.text("Obrázek se generuje…")).toExist();
          s.expect(Locator.inside(modal, button("Přidat fotku suroviny Koriandr"))).toHaveAttribute(
            "aria-busy",
            "true",
          );
          s.expect(Locator.inside(modal, textbox("Název"))).toBeDisabled();
          s.expect(Locator.inside(modal, button("Přidat surovinu"))).toBeDisabled();
          s.click(button("Zrušit generování obrázku"));
          expect(Arr.map(s.interrupted, (command) => command.name)).toEqual(["namko/PhotoWork"]);
          s.expect(Locator.inside(modal, textbox("Název"))).toBeDisabled(false);
          s.expect(Locator.inside(modal, button("Přidat surovinu"))).toBeDisabled(false);
          s.click(Locator.inside(modal, button("Zrušit")));
          s.expect(modal).toBeAbsent();
          s.expectNone();
        }),
      ),
    ).resolves.toBeUndefined());

  test("cancelling the new ingredient modal stops its photo task and frees its preview", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([]));
          s.click(button("Plán")).click(button("+ Nový recept"));
          s.type(HtmlLocator.role("combobox", { name: "Surovina" }), "Vejce");
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.click(HtmlLocator.role("option", { name: "+ Nová surovina „Vejce“" }));
          const modal = dialog("Nová surovina");
          s.click(Locator.inside(modal, button("Přidat fotku suroviny Vejce")));
          upload(s, { dialog: "Fotka suroviny", preview: "p4" });
          s.click(Locator.inside(modal, button("Změnit fotku suroviny Vejce")));
          s.click(Locator.inside(dialog("Fotka suroviny"), button("Vygenerovat obrázek")));
          s.click(Locator.inside(dialog("Fotka suroviny"), button("Odeslat a vygenerovat")));
          s.expectHas(PhotoWork);
          s.click(Locator.inside(modal, button("Zrušit")));
          expect(Arr.map(s.interrupted, (command) => command.name)).toEqual(["namko/PhotoWork"]);
          releases(s);
          s.expect(modal).toBeAbsent();
        }),
      ),
    ).resolves.toBeUndefined());
});

describe("shopping item photos", () => {
  test("list rows show the item's photo", () =>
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
        }),
      ),
    ).resolves.toBeUndefined());

  test("an exact household name attaches the photo before adding the item to the list", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.type(HtmlLocator.role("combobox", { name: "Položka" }), "Mléko");
          s.expectMount(RevealOption({ key: "shopping-item-options" }));
          s.click(button("Přidat fotku položky Mléko"));
          expect(upload(s, { dialog: "Fotka položky", preview: "jug" })).toEqual({ item: "milk" });
          s.click(button("Přidat položku"));
          releases(s);
          performed(s, { _tag: "AddItem", item: "milk", name: "Mléko", unit: "", amount: null });
        }),
      ),
    ).resolves.toBeUndefined());

  test("correcting accents keeps a new shopping item's staged photo", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([]));
          const field = HtmlLocator.role("combobox", { name: "Položka" });
          s.type(field, "Mleko").click(button("Přidat fotku položky Mleko"));
          upload(s, { dialog: "Fotka položky", preview: "jug" });
          s.type(field, "Mléko");
          s.expect(image(button("Změnit fotku položky Mléko"))).toHaveAttribute("src", "blob:jug");
          s.click(button("Přidat položku"));
          releases(s);
          performed(s, {
            _tag: "AddItem",
            item: null,
            name: "Mléko",
            unit: "",
            amount: null,
            itemPhoto: "jug",
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("a picked item's saved preview clears when the typed spelling resolves elsewhere", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.type(HtmlLocator.role("combobox", { name: "Položka" }), "mlé");
          s.expectMount(RevealOption({ key: "shopping-item-options" }));
          s.click(HtmlLocator.role("option", { name: "Mléko" }));
          s.click(button("Změnit fotku položky Mléko"));
          expect(upload(s, { dialog: "Fotka položky", preview: "jug" })).toEqual({ item: "milk" });
          s.type(HtmlLocator.role("combobox", { name: "Položka" }), "Mleko");
          releases(s);
          s.expect(image(button("Přidat fotku položky Mleko"))).toBeAbsent();
        }),
      ),
    ).resolves.toBeUndefined());

  test("a new item is added with the photo chosen for it, after the queue takes it", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([]));
          s.expect(button("Přidat fotku položky")).toBeDisabled();
          s.type(HtmlLocator.role("combobox", { name: "Položka" }), "Jogurt");
          s.click(button("Přidat fotku položky Jogurt"));
          s.expect(dialog("Fotka položky")).toExist();
          s.expect(dialog("Fotka položky")).toHaveAttribute("closedby", "any");
          s.expect(dialog("Fotka položky")).toHaveAttribute("class", bottomDrawerClass);
          s.click(Locator.inside(dialog("Fotka položky"), button("Vygenerovat obrázek")));
          s.click(Locator.inside(dialog("Fotka položky"), button("Odeslat a vygenerovat")));
          s.click(button("Přidat položku"));
          s.expect(Locator.text("Počkejte, než se fotka uloží do fronty.")).toExist();
          s.resolve(
            PhotoWork,
            Msg.UploadedPhoto({ attached: false, photo: "p5", preview: "blob:p5" }),
          );
          s.expect(image(button("Změnit fotku položky Jogurt"))).toHaveAttribute("src", "blob:p5");
          s.click(button("Přidat položku"));
          releases(s);
          performed(s, {
            _tag: "AddItem",
            item: null,
            name: "Jogurt",
            unit: "",
            amount: null,
            itemPhoto: "p5",
          });
          s.expect(button("Přidat fotku položky")).toBeDisabled();
        }),
      ),
    ).resolves.toBeUndefined());

  test("a failed upload keeps the item addable without a photo", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([]));
          s.type(HtmlLocator.role("combobox", { name: "Položka" }), "Jogurt").click(
            button("Přidat fotku položky Jogurt"),
          );
          s.click(Locator.inside(dialog("Fotka položky"), button("Vygenerovat obrázek")));
          s.click(Locator.inside(dialog("Fotka položky"), button("Odeslat a vygenerovat")));
          s.resolve(PhotoWork, Msg.FailedPhoto({ reason: "offline" }));
          s.expect(Locator.text("Až budete online, zkuste fotku uložit znovu.")).toExist();
          s.click(button("Přidat položku"));
          performed(s, { _tag: "AddItem", item: null, name: "Jogurt", unit: "", amount: null });
        }),
      ),
    ).resolves.toBeUndefined());

  test("editing the quantity after upload sends only the quantity", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.click(button("Upravit Mléko")).click(button("Změnit fotku položky Mléko"));
          upload(s, { dialog: "Fotka položky", preview: "jug" });
          s.type(textbox("Množství (l)"), "5").click(button("Zavřít"));
          releases(s);
          performed(s, {
            _tag: "Record",
            intent: { kind: "set", item: "milk", unit: "l", amount: 5 },
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("generating a row photo saves it without submitting the amount", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.click(button("Upravit Mléko"));
          const change = button("Změnit fotku položky Mléko");
          s.expect(image(change)).toHaveAttribute("src", "/api/photos/m1");
          s.click(change).click(
            Locator.inside(dialog("Fotka položky"), button("Vygenerovat obrázek")),
          );
          s.expect(dialog("Fotka položky")).toHaveText(sendsOnlyItemName);
          s.click(button("Odeslat a vygenerovat"));
          expect(photoSource(s)).toEqual({
            _tag: "Generated",
            dish: { name: "Mléko", ingredients: [], subject: "ingredient" },
          });

          s.expectHas(PhotoWork);

          expect(ownerOf(s)).toEqual({ item: "milk" });
          s.resolve(
            PhotoWork,
            Msg.UploadedPhoto({ attached: true, photo: "p6", preview: "blob:p6" }),
          );
          s.click(button("Zavřít"));
          releases(s);
          s.expectNone();
        }),
      ),
    ).resolves.toBeUndefined());

  test("leaving the plan stops an ingredient photo task and frees the editor's previews", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk, recipe]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.click(button("Plán")).click(button("+ Nový recept"));
          s.type(HtmlLocator.role("combobox", { name: "Surovina" }), "Vejce");
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.click(HtmlLocator.role("option", { name: "+ Nová surovina „Vejce“" }));
          const modal = dialog("Nová surovina");
          s.click(Locator.inside(modal, button("Přidat fotku suroviny Vejce")));
          upload(s, { dialog: "Fotka suroviny", preview: "p7" });
          s.click(Locator.inside(modal, button("Změnit fotku suroviny Vejce")));
          s.click(Locator.inside(dialog("Fotka suroviny"), button("Vygenerovat obrázek")));
          s.click(Locator.inside(dialog("Fotka suroviny"), button("Odeslat a vygenerovat")));
          s.expectHas(PhotoWork);
          s.click(button("Seznam")).expectMount(RevealNext({ key: "milk/l/1/0" }));
          expect(Arr.map(s.interrupted, (command) => command.name)).toEqual(["namko/PhotoWork"]);
          releases(s);
        }),
      ),
    ).resolves.toBeUndefined());

  test("closing a row stops its photo task", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.click(button("Upravit Mléko")).click(button("Změnit fotku položky Mléko"));
          s.click(Locator.inside(dialog("Fotka položky"), button("Vygenerovat obrázek")));
          s.click(Locator.inside(dialog("Fotka položky"), button("Odeslat a vygenerovat")));
          s.expectHas(PhotoWork);
          s.click(button("Zavřít"));
          expect(Arr.map(s.interrupted, (command) => command.name)).toEqual(["namko/PhotoWork"]);
          s.click(button("Upravit Mléko"));
          s.expect(image(button("Změnit fotku položky Mléko"))).toHaveAttribute(
            "src",
            "/api/photos/m1",
          );
          s.click(button("Zavřít"));
          s.expectNone();
        }),
      ),
    ).resolves.toBeUndefined());
});

test("renaming a shopping addition drops the previous item's picture", () =>
  expect(
    run(
      Effect.gen(function* () {
        const s = yield* open(ready([]));
        s.type(HtmlLocator.role("combobox", { name: "Položka" }), "Jogurt");
        s.click(button("Přidat fotku položky Jogurt"));
        upload(s, { dialog: "Fotka položky", preview: "yogurt" });
        s.type(HtmlLocator.role("combobox", { name: "Položka" }), "Mléko");
        releases(s);
        s.click(button("Přidat položku"));
        performed(s, { _tag: "AddItem", item: null, name: "Mléko", unit: "", amount: null });
      }),
    ),
  ).resolves.toBeUndefined());

test("cancelling the recipe editor frees staged new-ingredient previews without saving", () =>
  expect(
    run(
      Effect.gen(function* () {
        const s = yield* open(ready([]));
        s.click(button("Plán")).click(button("+ Nový recept"));
        s.type(HtmlLocator.role("combobox", { name: "Surovina" }), "Mouka");
        s.expectMount(RevealOption({ key: "ingredient-0-options" }));
        s.click(HtmlLocator.role("option", { name: "+ Nová surovina „Mouka“" }));
        const modal = dialog("Nová surovina");
        s.click(Locator.inside(modal, button("Přidat fotku suroviny Mouka")));
        upload(s, { dialog: "Fotka suroviny", preview: "f" });
        s.click(Locator.inside(modal, button("Přidat surovinu")));
        s.expect(Locator.inside(dialog("Nový recept"), Locator.tag("img"))).toHaveAttribute(
          "src",
          "blob:f",
        );
        s.click(Locator.inside(dialog("Nový recept"), button("Zrušit")));
        releases(s);
        s.expectNone();
      }),
    ),
  ).resolves.toBeUndefined());
