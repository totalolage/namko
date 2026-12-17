import { describe, expect, test } from "bun:test";
import { Component } from "@effect/ui";
import { HtmlFiles } from "@effect/ui/html";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { Action } from "../src/app/messages";
import type { ClientState } from "../src/household";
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
  Effect.map(HtmlScene.make(components.App, {}), (s) =>
    s.subscription("client", Msg.ChangedClient({ state })),
  );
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

const jpeg = new File([new Uint8Array([1])], "a.jpg", { type: "image/jpeg" });

/** Chooses a file in the open photo dialog and lets the queue accept it. */
const upload = (s: Scene, input: { readonly dialog: string; readonly preview: string }) => {
  s.click(Locator.inside(dialog(input.dialog), button("Nahrát obrázek")));
  s.resolve(HtmlFiles.Pick, { opened: true, files: [jpeg] });
  if (photoSource(s)?._tag !== "Chosen") throw new Error("Expected the chosen file to be stored");
  s.expect(dialog(input.dialog)).toBeAbsent();
  s.expect(Locator.text("Fotka se ukládá do fronty…")).toExist();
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
            s.click(Locator.inside(dialog("Fotka jídla"), button("Nahrát obrázek")));
            s.resolve(HtmlFiles.Pick, { opened: true, files: [jpeg] });
            const first = op({ kind: "recipe", recipe: "r1", base: recipe.id, photo: "first" });
            const publish = () =>
              s.subscription("client", Msg.ChangedClient({ state: ready([milk, recipe, first]) }));
            if (timing === "before") publish();
            s.click(button("Zrušit ukládání fotky"));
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

  test("a typed ingredient can already belong to the household", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([]));
          s.click(button("Plán")).click(button("+ Nový recept"));
          s.type(HtmlLocator.role("combobox", { name: "Surovina" }), "Mleko");
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.subscription("client", Msg.ChangedClient({ state: ready([milk]) }));
          s.click(button("Přidat fotku suroviny Mleko"));
          expect(upload(s, { dialog: "Fotka suroviny", preview: "jug" })).toEqual({ item: "milk" });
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

  test("a photo-only ingredient edit attaches to the item without resaving recipe lines", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* editRecipe;
          s.click(button("Upravit"));
          const change = button("Změnit fotku suroviny Mléko");
          s.expect(image(change)).toHaveAttribute("src", "/api/photos/m1");
          s.expect(change).toHaveAttribute("aria-haspopup", "dialog");
          s.click(change);
          s.expect(dialog("Fotka suroviny")).toExist();
          s.expect(dialog("Fotka suroviny")).toHaveAttribute("closedby", "any");
          s.expect(dialog("Fotka suroviny")).toHaveAttribute("class", bottomDrawerClass);
          s.expect(dialog("Upravit recept")).toHaveAttribute("closedby", false);
          expect(upload(s, { dialog: "Fotka suroviny", preview: "p2" })).toEqual({ item: "milk" });
          s.expect(image(change)).toHaveAttribute("src", "blob:p2");
          s.click(button("Zavřít"));
          releases(s);
          s.expectNone();
        }),
      ),
    ).resolves.toBeUndefined());

  test("renaming a line drops the photo chosen for its old name", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([]));
          s.click(button("Plán")).click(button("+ Nový recept"));
          s.type(textbox("Název jídla"), "Lívance");
          s.expect(button("Přidat fotku suroviny")).toBeDisabled();
          s.type(HtmlLocator.role("combobox", { name: "Surovina" }), "Vejce");
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.click(button("Přidat fotku suroviny Vejce"));
          upload(s, { dialog: "Fotka suroviny", preview: "p3" });
          // A corrected spelling keeps it; a different name does not.
          s.type(HtmlLocator.role("combobox", { name: "Surovina" }), " vejce ");
          s.expect(image(button("Změnit fotku suroviny vejce"))).toHaveAttribute("src", "blob:p3");
          s.type(HtmlLocator.role("combobox", { name: "Surovina" }), "Mouka");
          releases(s);
          s.expect(image(button("Přidat fotku suroviny Mouka"))).toBeAbsent();
          s.click(button("Uložit recept"));
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "",
            base: "",
            name: "Lívance",
            photo: null,
            ingredients: [{ item: "", name: "Mouka", unit: "", amount: null }],
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("an ingredient generation sends only the item name and can be cancelled", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* editRecipe;
          s.click(button("Upravit")).click(button("Změnit fotku suroviny Mléko"));
          s.click(Locator.inside(dialog("Fotka suroviny"), button("Vygenerovat obrázek")));
          s.expect(dialog("Fotka suroviny")).toHaveText(sendsOnlyItemName);
          s.expectNone();
          s.click(button("Odeslat a vygenerovat"));
          expect(photoSource(s)).toEqual({
            _tag: "Generated",
            dish: { name: "Mléko", ingredients: [], subject: "ingredient" },
          });
          s.expect(Locator.text("Obrázek se generuje…")).toExist();
          s.expect(button("Změnit fotku suroviny Mléko")).toHaveAttribute("aria-busy", "true");
          // Every photo waits while one is busy.
          s.expect(button("Přidat fotku jídla")).toBeDisabled();

          s.click(button("Zrušit generování obrázku"));
          expect(Arr.map(s.interrupted, (command) => command.name)).toEqual(["namko/PhotoWork"]);
          s.expect(button("Změnit fotku suroviny Mléko")).toBeDisabled(false);
          s.click(button("Zavřít"));
          s.expectNone();
        }),
      ),
    ).resolves.toBeUndefined());

  test("removing a line stops its photo task and frees its preview", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* editRecipe;
          s.click(button("Upravit")).click(button("Změnit fotku suroviny Mléko"));
          upload(s, { dialog: "Fotka suroviny", preview: "p4" });
          s.click(button("Změnit fotku suroviny Mléko"));
          s.click(Locator.inside(dialog("Fotka suroviny"), button("Nahrát obrázek")));
          s.resolve(HtmlFiles.Pick, { opened: true, files: [jpeg] });
          s.expectHas(PhotoWork);
          s.click(button("Odebrat surovinu Mléko"));
          expect(Arr.map(s.interrupted, (command) => command.name)).toEqual(["namko/PhotoWork"]);
          releases(s);
          s.expect(button("Změnit fotku suroviny Mléko")).toBeAbsent();
          s.resolve(EditDelay, Msg.EditPaused());
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "r1",
            base: recipe.id,
            name: null,
            photo: null,
            ingredients: [],
          });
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
          s.type(textbox("Položka"), "Mléko").click(button("Přidat fotku položky Mléko"));
          expect(upload(s, { dialog: "Fotka položky", preview: "jug" })).toEqual({ item: "milk" });
          s.click(button("Přidat položku"));
          releases(s);
          performed(s, { _tag: "AddItem", item: "milk", name: "Mléko", unit: "", amount: null });
        }),
      ),
    ).resolves.toBeUndefined());

  test("a picked item's saved preview clears when the typed spelling resolves elsewhere", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.type(textbox("Položka"), "mlé").click(button("Mléko"));
          s.click(button("Změnit fotku položky Mléko"));
          expect(upload(s, { dialog: "Fotka položky", preview: "jug" })).toEqual({ item: "milk" });
          s.type(textbox("Položka"), "Mleko");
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
          s.type(textbox("Položka"), "Jogurt");
          s.click(button("Přidat fotku položky Jogurt"));
          s.expect(dialog("Fotka položky")).toExist();
          s.expect(dialog("Fotka položky")).toHaveAttribute("closedby", "any");
          s.expect(dialog("Fotka položky")).toHaveAttribute("class", bottomDrawerClass);
          s.click(Locator.inside(dialog("Fotka položky"), button("Nahrát obrázek")));
          s.resolve(HtmlFiles.Pick, { opened: true, files: [jpeg] });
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
          s.type(textbox("Položka"), "Jogurt").click(button("Přidat fotku položky Jogurt"));
          s.click(Locator.inside(dialog("Fotka položky"), button("Nahrát obrázek")));
          s.resolve(HtmlFiles.Pick, { opened: true, files: [jpeg] });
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
          s.click(button("Plán")).click(button("Lívance")).click(button("Upravit"));
          s.click(button("Změnit fotku suroviny Mléko"));
          upload(s, { dialog: "Fotka suroviny", preview: "p7" });
          s.click(button("Změnit fotku suroviny Mléko"));
          s.click(Locator.inside(dialog("Fotka suroviny"), button("Nahrát obrázek")));
          s.resolve(HtmlFiles.Pick, { opened: true, files: [jpeg] });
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
          s.click(Locator.inside(dialog("Fotka položky"), button("Nahrát obrázek")));
          s.resolve(HtmlFiles.Pick, { opened: true, files: [jpeg] });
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
        s.type(textbox("Položka"), "Jogurt");
        s.click(button("Přidat fotku položky Jogurt"));
        upload(s, { dialog: "Fotka položky", preview: "yogurt" });
        s.type(textbox("Položka"), "Mléko");
        releases(s);
        s.click(button("Přidat položku"));
        performed(s, { _tag: "AddItem", item: null, name: "Mléko", unit: "", amount: null });
      }),
    ),
  ).resolves.toBeUndefined());

test("removing an earlier line keeps the upload on the right ingredient", () =>
  expect(
    run(
      Effect.gen(function* () {
        const entry = op({
          kind: "recipe",
          recipe: "r1",
          base: "",
          name: "Lívance",
          ingredients: [
            { item: "a", name: "Vejce", unit: "", amount: null },
            { item: "b", name: "Mouka", unit: "", amount: null },
          ],
        });
        const s = yield* open(ready([entry]));
        s.click(button("Plán")).click(button("Lívance")).click(button("Upravit"));
        s.click(button("Přidat fotku suroviny Mouka"));
        s.click(Locator.inside(dialog("Fotka suroviny"), button("Nahrát obrázek")));
        s.resolve(HtmlFiles.Pick, { opened: true, files: [jpeg] });
        s.click(button("Odebrat surovinu Vejce"));
        s.resolve(PhotoWork, Msg.UploadedPhoto({ attached: true, photo: "f", preview: "blob:f" }));
        s.expect(image(button("Změnit fotku suroviny Mouka"))).toHaveAttribute("src", "blob:f");
        s.resolve(EditDelay, Msg.EditPaused());
        performed(s, {
          _tag: "SaveRecipe",
          recipe: "r1",
          base: entry.id,
          name: null,
          photo: null,
          ingredients: [{ item: "b", name: "Mouka", unit: "", amount: null }],
        });
      }),
    ),
  ).resolves.toBeUndefined());
