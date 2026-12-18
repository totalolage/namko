import { describe, expect, test } from "bun:test";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { smartLaunchTarget } from "../../../packages/core/src/home";
import type { Operation } from "../../../packages/core/src/operations";
import { stockStops } from "../../../packages/core/src/stock";
import { Action } from "../src/app/messages";
import type { Intent } from "../src/household";
import { kitchenNeeds, remainder, stockAt, stockStep, stockText, toBuy } from "../src/kitchen";
import { type Need, projection } from "../src/present";
import { blankLink, judgeLink, unitLookup, unitNamed } from "../src/units";
import { load } from "./etsx";
import { op, ready } from "./fixtures";

const { components } = await load();
const { Msg } = await import("../src/app/messages");
const { EditDelay } = await import("../src/app/autosave");
const { Perform } = await import("../src/app/perform");
const { RevealNext, RevealOption } = await import("../src/ui/reveal.etsx");

const run = (effect: Effect.Effect<void, never, Scope.Scope>) =>
  effect.pipe(Effect.scoped, Effect.runPromise);
const button = (name: string) => HtmlLocator.role("button", { name });
const textbox = (name: string) => HtmlLocator.role("textbox", { name });
const combobox = (name: string) => HtmlLocator.role("combobox", { name });
const option = (name: string) => HtmlLocator.role("option", { name });
const dialog = (name: string) => HtmlLocator.role("dialog", { name });
const heading = (name: string) => HtmlLocator.role("heading", { name });
const slider = HtmlLocator.role("slider", { name: "Máme doma" });
const taste = HtmlLocator.role("checkbox", { name: "Podle chuti" });

const open = (operations: readonly Operation[]) =>
  Effect.map(HtmlScene.make(components.App, {}), (s) => {
    const state = ready(operations);
    s.subscription("client", Msg.ChangedClient({ state }));
    if (
      smartLaunchTarget({
        projection: projection(state.operations),
        membership: state.membership,
      }) === "home"
    ) {
      performed(s, { _tag: "LoadMembers" });
      s.click(button("Seznam"));
    }
    return s;
  });
type Scene = Effect.Success<ReturnType<typeof open>>;

const sameAction = Schema.toEquivalence(Action);
const sentAction = Schema.decodeUnknownOption(Schema.Struct({ action: Action }));

const performed = (s: Scene, action: Action) => {
  s.expectHas(Perform);
  const sent = Option.getOrUndefined(sentAction(s.pending.at(-1)?.command.args));
  if (sent === undefined || !sameAction(sent.action, action))
    throw new Error(`Expected ${Bun.inspect(action)}, got ${Bun.inspect(sent?.action)}`);
  s.resolve(Perform, Msg.SucceededAction({ action: action._tag }));
};
const recorded = (s: Scene, intent: Intent) => performed(s, { _tag: "Record", intent });

const tomatoes = { item: "tomato", name: "Loupaná rajčata" };
const salt = { item: "salt", name: "Sůl", unit: "", amount: null, toTaste: true };
const chilli = op({
  kind: "recipe",
  recipe: "r1",
  base: "",
  name: "Chilli",
  ingredients: [
    { ...tomatoes, unit: "konzerva", amount: 1 },
    { ...tomatoes, unit: "g", amount: 400 },
    { item: "beans", name: "Čerstvé fazole", unit: "konzervy", amount: 2 },
    salt,
  ],
});
const plan = op({ kind: "plan", recipe: "r1", batch: "b1", multiplier: 1 });
const plurals = op({
  kind: "link",
  from: "konzerva",
  to: "konzervy",
  fromAmount: 1,
  toAmount: 1,
});
const contents = op({
  kind: "link",
  from: "konzerva",
  to: "g",
  fromAmount: 1,
  toAmount: 400,
  forItem: "tomato",
});

describe("household unit lookup", () => {
  const { units } = projection([chilli]);

  test("finds units by name, plural form, abbreviation and without diacritics", () => {
    expect(unitNamed(units)("Lžic")).toBe("lžíce");
    expect(unitNamed(units)("gramů")).toBe("g");
    expect(unitNamed(units)("kus")).toBe("ks");
    expect(unitNamed(units)("pl")).toBe("lžíce");
    // An unlinked plural stays its own unit until the household links it.
    expect(unitNamed(units)("konzervy")).toBe("konzervy");
    expect(unitNamed(units)("konzerv")).toBe("konzerva");
    expect(unitNamed(units)("100 ml")).toBeNull();
    expect(unitNamed(units)(" ")).toBeNull();
    const found = unitLookup(units)("lz");
    expect(Arr.map(found.matches, (match) => match.name)).toEqual(["lžíce", "lžička"]);
    expect(found.create).toBe("lz");
    expect(unitLookup(units)("lžíce").create).toBeNull();
    expect(unitLookup(units)("").matches.length).toBeGreaterThan(9);
  });

  test("deduplicates dotted, cased and linked variants in lookup choices", () => {
    const dotted = op({ kind: "unit", unit: "ks." });
    const upper = op({ kind: "unit", unit: "G" });
    const { units: noisy } = projection([chilli, dotted, upper]);
    const all = unitLookup(noisy)("").matches;
    expect(Arr.filter(all, (m) => m.unit === "ks")).toHaveLength(1);
    expect(Arr.some(all, (m) => m.unit === "ks." || m.unit === "G" || m.unit === "konzervy")).toBe(
      false,
    );
    expect(unitLookup(noisy)("ks.")).toMatchObject({
      matches: [{ unit: "ks", name: "kus" }],
      create: null,
    });
    expect(unitLookup(noisy)(".").create).toBeNull();
  });
});

describe("recipe units", () => {
  const unit = combobox("Jednotka");
  const editing = Effect.map(open([chilli]), (s) =>
    s
      .click(button("Plán"))
      .click(button("+ Nový recept"))
      .type(textbox("Název jídla"), "Salsa")
      .type(combobox("Surovina"), "Cibule")
      .expectMount(RevealOption({ key: "ingredient-0-options" }))
      .click(option("+ Nová surovina „Cibule“"))
      .click(Locator.inside(dialog("Nová surovina"), button("Přidat surovinu"))),
  );
  const saved = (ingredients: Extract<Action, { _tag: "SaveRecipe" }>["ingredients"]): Action => ({
    _tag: "SaveRecipe",
    recipe: "",
    base: "",
    name: "Salsa",
    photo: null,
    ingredients,
  });

  test("a picked unit follows the amount's plural and saves its identity", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* editing;
          s.type(textbox("Množství"), "2").focus(unit);
          s.expectMount(RevealOption({ key: "unit-0-options" }));
          s.type(unit, "lz").click(option("lžička ČL · 5 ml"));
          s.expect(unit).toHaveAttribute("aria-expanded", "false");
          s.expect(unit).toHaveValue("lžičky");
          s.type(textbox("Množství"), "5").expect(unit).toHaveValue("lžiček");
          s.type(textbox("Množství"), "0,5").expect(unit).toHaveValue("lžičky");
          s.click(button("Uložit recept"));
          performed(s, saved([{ item: "", name: "Cibule", unit: "lžička", amount: 0.5 }]));
        }),
      ),
    ).resolves.toBeUndefined());

  test("typing a dotted spelling resolves to its canonical unit even if a dotted entry exists", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open([chilli, op({ kind: "unit", unit: "ks." })]);
          s.click(button("Plán"))
            .click(button("+ Nový recept"))
            .type(textbox("Název jídla"), "Salsa")
            .type(combobox("Surovina"), "Cibule")
            .expectMount(RevealOption({ key: "ingredient-0-options" }))
            .click(option("+ Nová surovina „Cibule“"))
            .click(Locator.inside(dialog("Nová surovina"), button("Přidat surovinu")));
          s.type(textbox("Množství"), "2").type(unit, "ks.");
          s.expectMount(RevealOption({ key: "unit-0-options" }));
          s.expect(option("kus ks · kusy · kusů")).toExist();
          s.expect(option("ks.")).toBeAbsent();
          s.expect(option("+ Přidat „ks.“")).toBeAbsent();
          s.click(button("Uložit recept"));
          performed(s, saved([{ item: "", name: "Cibule", unit: "ks", amount: 2 }]));
        }),
      ),
    ).resolves.toBeUndefined());

  test("editing an existing recipe preserves untouched historical dotted units while canonicalizing edited ones", () =>
    expect(
      run(
        Effect.gen(function* () {
          const omelette = op({
            kind: "recipe",
            recipe: "r-old",
            base: "",
            name: "Omeleta",
            ingredients: [
              { item: "egg", name: "Vejce", amount: 3, unit: "ks." },
              { item: "onion", name: "Cibule", amount: 100, unit: "g" },
            ],
          });
          const s = yield* open([omelette]);
          s.click(button("Plán")).click(button("Omeleta")).click(button("Upravit"));
          const unit1 = Locator.attr("id", "unit-1-input");
          s.type(unit1, "ks.");
          s.expectMount(RevealOption({ key: "unit-1-options" }));
          s.keydown(unit1, "Escape").resolve(EditDelay, Msg.EditPaused());
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "r-old",
            base: omelette.id,
            name: null,
            photo: null,
            ingredients: [
              { item: "egg", name: "Vejce", amount: 3, unit: "ks." },
              { item: "onion", name: "Cibule", amount: 100, unit: "ks" },
            ],
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("shopping add and custom purchase resolve dotted units while preserving untouched row units", () =>
    expect(
      run(
        Effect.gen(function* () {
          const eggs = op({
            kind: "add",
            item: "egg",
            name: "Vejce",
            unit: "ks.",
            amount: 6,
          });
          const s = yield* open([eggs]);
          s.expectMount(RevealNext({ key: "egg/ks./1/0" }));
          s.type(combobox("Položka"), "Jablka")
            .type(textbox("Množství"), "4")
            .type(textbox("Jednotka"), "ks.")
            .click(button("Přidat položku"));
          performed(s, { _tag: "AddItem", item: null, name: "Jablka", unit: "ks", amount: 4 });

          const openCustom = () => {
            s.fire(HtmlLocator.role("checkbox", { name: "Koupit Vejce" }), "contextmenu", {
              button: 2,
              x: 0,
              y: 0,
              shift: false,
              ctrl: false,
              alt: false,
              meta: false,
              pointerType: "touch",
            });
            s.click(button("Jiné množství nebo balení…"));
          };

          // Keeping the row's historical unit untouched preserves "ks.".
          openCustom();
          s.type(textbox("Počet"), "1").type(textbox("Obsah"), "6").click(button("Zapsat nákup"));
          performed(s, { _tag: "Buy", item: "egg", unit: "ks.", amount: 6, label: null });

          // Typing a different dotted/cased spelling canonicalizes to "ks".
          openCustom();
          s.type(textbox("Počet"), "1")
            .type(textbox("Obsah"), "6")
            .type(Locator.inside(dialog("Koupeno: Vejce"), textbox("Jednotka")), "KS.")
            .click(button("Zapsat nákup"));
          performed(s, { _tag: "Buy", item: "egg", unit: "ks", amount: 6, label: null });
        }),
      ),
    ).resolves.toBeUndefined());

  test("a new unit is added in place and saved with the recipe only", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* editing;
          s.type(textbox("Množství"), "1").type(unit, " špetka ");
          s.expectMount(RevealOption({ key: "unit-0-options" }));
          s.click(option("+ Přidat „špetka“"));
          s.expectNone();
          s.expect(unit).toHaveValue("špetka");
          s.expect(Locator.text("Nová jednotka, uloží se s receptem.")).toExist();
          s.type(textbox("Množství"), "3").expect(unit).toHaveValue("špetky");
          s.click(button("Uložit recept"));
          performed(s, saved([{ item: "", name: "Cibule", unit: "špetka", amount: 3 }]));
        }),
      ),
    ).resolves.toBeUndefined());

  test("to taste hides the amount and unit, and clearing it brings them back", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* editing;
          s.type(textbox("Množství"), "1").type(unit, "g");
          s.expectMount(RevealOption({ key: "unit-0-options" }));
          s.click(taste);
          s.expect(textbox("Množství")).toBeAbsent();
          s.expect(unit).toBeAbsent();
          s.click(taste);
          s.expect(textbox("Množství")).toHaveValue("1");
          s.expect(unit).toHaveValue("g");
          s.click(taste).click(button("Uložit recept"));
          performed(
            s,
            saved([{ item: "", name: "Cibule", unit: "", amount: null, toTaste: true }]),
          );
        }),
      ),
    ).resolves.toBeUndefined());

  test("an unchanged recipe with an ingredient to taste saves nothing", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open([chilli]);
          s.click(button("Plán")).click(button("Chilli"));
          s.expect(Locator.text("Sůl · Podle chuti")).toExist();
          s.expect(Locator.text("Čerstvé fazole · 2 konzervy")).toExist();
          s.click(button("Upravit")).click(button("Zavřít"));
          s.expectNone();
        }),
      ),
    ).resolves.toBeUndefined());
});

describe("kitchen stock", () => {
  const need = (fields: Partial<Need>): Need => ({
    ...tomatoes,
    unit: "konzerva",
    amount: 2,
    current: null,
    share: null,
    proposed: null,
    changed: false,
    reviewed: false,
    ...fields,
  });

  test("stops land on household sizes and always reach the whole need", () => {
    expect(stockStops({ amount: 2, unit: "konzerva" })).toBe(4);
    expect(stockStops({ amount: 12, unit: "ks" })).toBe(12);
    expect(stockStops({ amount: 1, unit: "kg" })).toBe(10);
    expect(stockStops({ amount: 1.5, unit: "kg" })).toBe(15);
    expect(stockStops({ amount: 400, unit: "g" })).toBe(16);
    for (const amount of [0.001, 1 / 3, 7.77, 1234, 1e9])
      for (const unit of ["g", "ks"]) {
        const stops = stockStops({ amount, unit });
        expect(Number.isInteger(stops) && stops >= 4 && stops <= 100).toBe(true);
        const last = stockStep({ amount, stops }) * stops;
        expect(last <= amount).toBe(true);
        expect(stockAt({ value: last, amount, stops })).toBe(amount);
      }
  });

  test("stock lowers the purchase to nothing but still shrinks an earlier contribution", () => {
    expect(remainder({ need: need({}), stock: 0.5 })).toBe(1.5);
    expect(remainder({ need: need({}), stock: 3 })).toBe(0);
    expect(toBuy({ need: need({}), stock: 2 })).toBe(false);
    expect(toBuy({ need: need({ share: 2, current: 2, proposed: 2 }), stock: 2 })).toBe(true);
    expect(toBuy({ need: need({ amount: null, unit: "" }), stock: 0 })).toBe(true);
  });

  test("counted stock reads in fractions with the right Czech form", () => {
    const { units } = projection([chilli]);
    const text = (amount: number) => stockText(units)({ amount, unit: "konzerva" });
    expect(Arr.map([0, 0.5, 1, 1.5, 2], text)).toEqual([
      "0 konzerv",
      "½ konzervy",
      "1 konzerva",
      "1½ konzervy",
      "2 konzervy",
    ]);
    expect(stockText(units)({ amount: 0.5, unit: "kg" })).toBe("0,5 kg");
  });

  test("a need the plan dropped is asked about once", () => {
    const dropped = need({ amount: 0, share: 2, changed: true });
    expect(kitchenNeeds([dropped, need({})])).toEqual({ reviewing: true, needs: [dropped] });
    expect(kitchenNeeds([{ ...dropped, changed: false }, need({})]).needs).toEqual([need({})]);
  });

  const kitchen = Effect.map(open([plurals, contents, chilli, plan]), (s) =>
    s.click(button("Plán")).click(button("Kontrola v kuchyni")),
  );
  const cans = button("Loupaná rajčata · 2 konzervy 800 g celkem");
  const check = (amount: number) => ({
    kind: "check" as const,
    ...tomatoes,
    unit: "konzerva",
    amount,
    share: amount,
    expected: 2,
  });

  test("a chosen need slides its stock and buys only the rest", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* kitchen;
          s.expect(slider).toBeAbsent();
          s.click(cans);
          s.expect(slider).toHaveAttribute("max", "2");
          s.expect(slider).toHaveAttribute("step", "0.5");
          s.expect(Locator.text("0 konzerv")).toExist();
          s.type(slider, "1.5");
          s.expect(Locator.text("1½ konzervy")).toExist();
          s.expect(Locator.text("½ konzervy")).toExist();
          s.click(button("Pokračovat (1)"));
          s.expect(textbox("Koupit kvůli receptům (konzerva)")).toHaveValue("0,5");
          s.click(button("Zpět")).type(slider, "1").click(button("Pokračovat (1)"));
          s.click(button("Přidat na seznam"));
          recorded(s, check(1));
          s.expectNone();
        }),
      ),
    ).resolves.toBeUndefined());

  test("enough at home leaves nothing to add, and salt to taste still counts", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* kitchen;
          s.click(cans).type(slider, "2");
          s.expect(Locator.text("Máme dost")).toExist();
          s.expect(button("Pokračovat (0)")).toBeDisabled();
          s.click(button("Sůl Podle chuti")).click(button("Pokračovat (1)"));
          s.click(button("Přidat na seznam"));
          recorded(s, {
            kind: "check",
            item: "salt",
            name: "Sůl",
            unit: "",
            amount: null,
            share: null,
            expected: null,
          });
          s.expectNone();
        }),
      ),
    ).resolves.toBeUndefined());

  test("a changed plan confirms only the affected needs", () =>
    expect(
      run(
        Effect.gen(function* () {
          const doubled = op({ kind: "plan", recipe: "r1", batch: "b1", multiplier: 2 });
          const s = yield* open([plurals, contents, chilli, plan, op(check(2)), doubled]);
          s.expectMount(RevealNext({ key: "tomato/konzerva/1/0" }));
          s.click(button("Plán")).click(button("Kontrola v kuchyni"));
          s.expect(dialog("Změněné suroviny")).toExist();
          s.expect(Locator.text("Čerstvé fazole · 4 konzervy")).toBeAbsent();
          s.expect(textbox("Koupit kvůli receptům (konzerva)")).toHaveValue("4");
          s.click(button("Potvrdit změny"));
          recorded(s, { ...check(4), expected: 4 });
          s.expectNone();
        }),
      ),
    ).resolves.toBeUndefined());
});

describe("linking units", () => {
  const shop = projection([chilli]);
  const judge = judgeLink(shop);
  const link = { ...blankLink, from: "konzerva", to: "g", toAmount: "400" };

  test("asks for what is missing and refuses contradictions", () => {
    expect(judge(blankLink).kind).toBe("incomplete");
    expect(judge({ ...link, fromAmount: "0" }).kind).toBe("error");
    expect(judge({ ...link, fromAmount: "" }).kind).toBe("error");
    expect(judge({ ...link, to: "konzerva" }).kind).toBe("error");
    expect(judge(link)).toEqual({
      kind: "incomplete",
      text: "Vyberte surovinu pro tento převod.",
    });
    expect(judge({ ...blankLink, from: "kg", to: "g", toAmount: "900" }).kind).toBe("error");
    expect(judge({ ...blankLink, from: "kg", to: "g", toAmount: "1000" })).toEqual({
      kind: "error",
      text: "Tyto jednotky už jsou propojené.",
    });
  });

  test("previews the ratio it would save", () => {
    expect(judge({ ...link, item: "tomato" })).toMatchObject({
      kind: "ready",
      title: "Loupaná rajčata",
      text: "2 konzervy = 800 g",
      link: { from: "konzerva", to: "g", fromAmount: 1, toAmount: 400, forItem: "tomato" },
    });
    // An item picked before the units changed is not saved with a global link.
    const forms = judge({ ...link, to: "konzervy", toAmount: "1", item: "tomato" });
    expect(forms).toMatchObject({ kind: "ready", text: "1 konzerva + 2 konzervy = 3 konzervy" });
    expect(forms.kind === "ready" && forms.link).toEqual({
      from: "konzerva",
      to: "konzervy",
      fromAmount: 1,
      toAmount: 1,
    });
  });

  const opened = Effect.map(open([chilli]), (s) => {
    s.click(button("Domácnost"));
    s.expectHas(Perform);
    s.resolve(Perform, Msg.SucceededAction({ action: "LoadMembers" }));
    s.click(button("Jednotky Názvy, převody a obsah balení"));
    s.expect(heading("Jednotky")).toExist();
    return s;
  });
  const side = (name: string) => HtmlLocator.role("group", { name });
  const left = side("Levá strana poměru");
  const right = side("Pravá strana poměru");

  test("a suggestion opens the ratio, can be restored and is linked", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* opened;
          s.click(button("Propojit konzerva a konzervy"));
          s.expect(heading("Propojit jednotky")).toExist();
          s.expect(button("Obnovit návrh")).toBeAbsent();
          s.type(Locator.inside(right, textbox("Množství")), "2");
          s.expect(Locator.text("Nelze propojit")).toExist();
          s.expect(button("Propojit jednotky")).toBeDisabled();
          s.click(button("Obnovit návrh")).click(button("Propojit jednotky"));
          recorded(s, {
            kind: "link",
            from: "konzerva",
            to: "konzervy",
            fromAmount: 1,
            toAmount: 1,
          });
          s.expect(Locator.text("Propojeno: konzerva = konzervy")).toExist();
          s.subscription("client", Msg.ChangedClient({ state: ready([chilli, plurals]) }));
          s.expect(button("Propojit konzerva a konzervy")).toBeAbsent();
        }),
      ),
    ).resolves.toBeUndefined());

  test("package contents ask which item they belong to", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* opened;
          const item = combobox("Platí jen pro surovinu");
          s.type(HtmlLocator.role("searchbox", { name: "Hledat jednotku" }), "konzerva");
          s.click(button("konzerva konzervy · konzerv"));
          s.expect(item).toBeAbsent();
          s.change(Locator.inside(right, combobox("Jednotka")), "gram");
          s.type(Locator.inside(right, textbox("Množství")), "400");
          s.expect(button("Propojit jednotky")).toBeDisabled();
          s.change(item, "Loupaná rajčata");
          s.expect(Locator.text("2 konzervy = 800 g")).toExist();
          s.expect(Locator.inside(left, textbox("Množství"))).toHaveValue("1");
          s.click(button("Propojit jednotky"));
          recorded(s, {
            kind: "link",
            from: "konzerva",
            to: "g",
            fromAmount: 1,
            toAmount: 400,
            forItem: "tomato",
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("search offers its text as a new unit and refuses a known one", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* opened;
          s.type(HtmlLocator.role("searchbox", { name: "Hledat jednotku" }), "špetka");
          s.expect(Locator.text("Žádná jednotka nenalezena.")).toExist();
          s.click(button("+ Přidat jednotku"));
          const name = textbox("Název jednotky");
          s.expect(name).toHaveValue("špetka");
          s.type(name, "gramy").click(button("Přidat"));
          s.expect(HtmlLocator.role("alert")).toHaveText("Jednotka gram už existuje.");
          s.type(name, " špetka ").click(button("Přidat"));
          recorded(s, { kind: "unit", unit: "špetka" });
          s.expect(dialog("Přidat jednotku")).toBeAbsent();
          s.click(button("Zpět"));
          s.expect(heading("Domácnost")).toExist();
        }),
      ),
    ).resolves.toBeUndefined());

  test("refusing a 1 : 1 linked variant names the visible canonical unit", () =>
    expect(
      run(
        Effect.gen(function* () {
          const linkedVariant = op({
            kind: "link",
            from: "konzerva",
            to: "konz.",
            fromAmount: 1,
            toAmount: 1,
          });
          const s = yield* open([chilli, op({ kind: "unit", unit: "konz." }), linkedVariant]);
          s.click(button("Domácnost"));
          s.expectHas(Perform);
          s.resolve(Perform, Msg.SucceededAction({ action: "LoadMembers" }));
          s.click(button("Jednotky Názvy, převody a obsah balení"));
          s.click(button("+ Přidat jednotku"));
          s.type(textbox("Název jednotky"), "konz.").click(button("Přidat"));
          s.expect(HtmlLocator.role("alert")).toHaveText("Jednotka konzerva už existuje.");
        }),
      ),
    ).resolves.toBeUndefined());
});
