import { describe, expect, test } from "bun:test";
import { Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Str from "effect/String";
import { smartLaunchTarget } from "../../../packages/core/src/home";
import type { Operation } from "../../../packages/core/src/operations";
import { Action, EditOrigin } from "../src/app/messages";
import type { ClientState, Members } from "../src/household";
import { projection } from "../src/present";
import { Language } from "../src/ui/language";
import { load } from "./etsx";
import { by, op, ready } from "./fixtures";

const { components } = await load();
const { Msg } = await import("../src/app/messages");
const { EditDelay } = await import("../src/app/autosave");
const { Perform } = await import("../src/app/perform");
const { RevealNext, RevealOption } = await import("../src/ui/reveal.etsx");
const { ChooseLanguage } = await import("../src/ui/language");
const { PhotoSource, PhotoWork, ReleasePreview } = await import("../src/app/photo");

const carriesMilk = /Přejde do dalšího nákupu.*Mléko 3 l/s;
const mentionsMilk = /Mléko/;
const mentionsBread = /Chléb/;
const potatoShare = /Brambory · 1 kg/;
const alreadyMember = /už je členem/;
const martaMoves = /Pod Filip přejdou: Marta/;
const janaInvitation = /jana@example.com/;
const needsConnection = /vyžaduje připojení/;
const pendingClose = "Uzavření nákupu čeká na připojení.";
const sendsOnlyNames =
  /pošle jen název jídla a názvy surovin, nejdřív službě OpenAI\..*pošle stejné názvy službě Google Gemini/;
const generatorBusy = /Generátor je teď vytížený/;
const bottomDrawerClass = /\bbottom-0\b/;
const drawerSheetCorners = /\brounded-t-3xl\b/;
const centeredDialogClass = /\bm-auto\b/;
const fullPhoneModalClass = /\bmax-w-none\b/;
const tabletCenteredClass = /\btablet:m-auto\b/;
const tabletMaxWidthClass = /\btablet:max-w-xl\b/;

const sameAction = Schema.toEquivalence(Action);
const sentAction = Schema.decodeUnknownOption(Schema.Struct({ action: Action }));
const chosenLanguage = Schema.decodeUnknownOption(Schema.Struct({ language: Language }));

const run = (effect: Effect.Effect<void, never, Scope.Scope>) =>
  effect.pipe(Effect.scoped, Effect.runPromise);
const button = (name: string) => HtmlLocator.role("button", { name });
const textbox = (name: string) => HtmlLocator.role("textbox", { name });
const combobox = (name: string) => HtmlLocator.role("combobox", { name });
const option = (name: string) => HtmlLocator.role("option", { name });
const dialog = (name: string) => HtmlLocator.role("dialog", { name });
const heading = (name: string) => HtmlLocator.role("heading", { name });
const installLink = HtmlLocator.role("link", { name: "Nainstalovat aplikaci pro Android" });
const language = (name: string) =>
  Locator.inside(HtmlLocator.role("group", { name: "Jazyk" }), button(name));

/** Both languages are offered by their own names, Czech is active, and Ukrainian is chosen. */
const switchesToUkrainian = (s: Scene) => {
  s.expect(language("Čeština")).toHaveAttribute("aria-pressed", "true");
  s.expect(language("Čeština")).toHaveAttribute("lang", "cs");
  s.expect(language("Українська")).toHaveAttribute("aria-pressed", "false");
  s.expect(language("Українська")).toHaveAttribute("lang", "uk");
  s.click(language("Українська"));
  s.expectHas(ChooseLanguage);
  const chosen = Option.getOrUndefined(chosenLanguage(s.pending.at(-1)?.command.args));
  if (chosen?.language !== "uk")
    throw new Error(`Expected Ukrainian to be chosen, got ${chosen?.language ?? "nothing"}`);
  s.resolve(ChooseLanguage, undefined);
};

/** Opens the app on a client state, settling initial Home launch to the list when applicable. */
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

/** Acknowledges a Perform command with the given action and settles it. */
const performed = (s: Scene, action: Action) => {
  s.expectHas(Perform);
  const sent = Option.getOrUndefined(sentAction(s.pending.at(-1)?.command.args));
  if (sent === undefined || !sameAction(sent.action, action)) {
    throw new Error(`Expected ${action._tag} as sent, got ${sent?.action._tag ?? "nothing"}`);
  }
  s.resolve(Perform, Msg.SucceededAction({ action: action._tag }));
};

const milk = op({ kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 3 });
const bread = op({ kind: "add", item: "bread", name: "Chléb", unit: "", amount: null });

describe("access (A1–A4, A7)", () => {
  test("first sync waits without household data and an empty household reaches L0", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* HtmlScene.make(components.App, {});
          s.expect(heading("Načítám domácnost…")).toExist();
          s.subscription(
            "client",
            Msg.ChangedClient({ state: { ...ready([]), status: "error", offline: true } }),
          );
          s.click(button("Zkusit znovu"));
          performed(s, { _tag: "Sync" });
          s.subscription("client", Msg.ChangedClient({ state: ready([]) }));
          performed(s, { _tag: "LoadMembers" });
          s.expect(heading("Kde začít?")).toExist();
          s.click(button("Seznam"));
          s.expect(heading("Seznam je prázdný")).toExist();
        }),
      ),
    ).resolves.toBeUndefined());

  test("incompatible client versions show an update prompt without leaking household data", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open({ ...ready([milk]), status: "incompatible" });
          s.expect(heading("Je potřeba aktualizovat")).toExist();
          s.expect(Locator.text("Mléko")).toBeAbsent();
          s.expect(Locator.text("Aktualizovat")).toExist();
        }),
      ),
    ).resolves.toBeUndefined());

  test("signed-out devices start Google sign-in", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open({ ...ready([]), status: "login", membership: "" });
          s.expect(Locator.text("Seznam je prázdný")).toBeAbsent();
          s.expect(installLink).toExist();
          s.click(button("Pokračovat přes Google"));
          performed(s, { _tag: "SignIn" });
        }),
      ),
    ).resolves.toBeUndefined());

  test("signed-out devices can switch the language", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open({ ...ready([]), status: "login", membership: "" });
          switchesToUkrainian(s);
        }),
      ),
    ).resolves.toBeUndefined());

  test("waiting, declined and removed accounts see no household content", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open({ ...ready([milk]), status: "waiting", membership: "" });
          s.expect(heading("Čekáte na schválení")).toExist();
          s.expect(Locator.text("Mléko")).toBeAbsent();
          s.click(button("Zkontrolovat znovu"));
          performed(s, { _tag: "Sync" });
          s.subscription(
            "client",
            Msg.ChangedClient({ state: { ...ready([]), status: "declined", membership: "" } }),
          );
          s.expect(heading("Přístup zamítnut")).toExist();
          s.subscription(
            "client",
            Msg.ChangedClient({ state: { ...ready([]), status: "removed", membership: "" } }),
          );
          s.expect(heading("Přístup odebrán")).toExist();
          s.click(button("Přihlásit jiný účet"));
          performed(s, { _tag: "SignOut" });
        }),
      ),
    ).resolves.toBeUndefined());
});

describe("shared list (L0–L3, S1)", () => {
  test("adds a typed item and keeps the draft after a validation error", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([]));
          s.type(combobox("Položka"), "Jogurt").type(textbox("Množství"), "dva");
          s.click(button("Přidat položku"));
          s.expect(HtmlLocator.role("alert")).toHaveText("Množství musí být nezáporné číslo.");
          s.expect(combobox("Položka")).toHaveValue("Jogurt");
          s.type(textbox("Množství"), "2").type(combobox("Jednotka"), "ks");
          s.expectMount(RevealOption({ key: "shopping-unit-options" }));
          s.click(button("Přidat položku"));
          performed(s, { _tag: "AddItem", item: null, name: "Jogurt", unit: "ks", amount: 2 });
          s.expect(combobox("Položka")).toHaveValue("");
        }),
      ),
    ).resolves.toBeUndefined());

  test("searches household units and adds a new unit from the shopping unit combobox", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([]));
          const unit = combobox("Jednotka");
          s.type(combobox("Položka"), "Bobkový list").type(textbox("Množství"), "1");
          s.click(unit);
          s.expectMount(RevealOption({ key: "shopping-unit-options" }));
          s.keydown(unit, "Escape");
          s.type(unit, "balení");
          s.expectMount(RevealOption({ key: "shopping-unit-options" }));
          s.click(option("+ Přidat „balení“"));
          s.expect(unit).toHaveValue("balení");
          s.click(button("Přidat položku"));
          performed(s, {
            _tag: "AddItem",
            item: null,
            name: "Bobkový list",
            unit: "balení",
            amount: 1,
          });
          s.type(combobox("Položka"), "Olej").type(textbox("Množství"), "2").type(unit, "LZICE");
          s.expectMount(RevealOption({ key: "shopping-unit-options" }));
          s.click(button("Přidat položku"));
          performed(s, {
            _tag: "AddItem",
            item: null,
            name: "Olej",
            unit: "lžíce",
            amount: 2,
          });
          s.type(combobox("Položka"), "Petržel")
            .type(textbox("Množství"), "1")
            .type(unit, " svazek ");
          s.expectMount(RevealOption({ key: "shopping-unit-options" }));
          s.click(button("Přidat položku"));
          performed(s, {
            _tag: "AddItem",
            item: null,
            name: "Petržel",
            unit: "svazek",
            amount: 1,
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("suggests household items while typing and reuses the chosen item", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.type(combobox("Položka"), "mlé");
          s.expectMount(RevealOption({ key: "shopping-item-options" }));
          s.click(option("Mléko")).click(button("Přidat položku"));
          performed(s, { _tag: "AddItem", item: "milk", name: "Mléko", unit: "", amount: null });
        }),
      ),
    ).resolves.toBeUndefined());

  test("keeps the next unchecked row at the bottom as items are ticked", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk, bread]));
          // New items are placed at the bottom, so bread is next.
          s.expectMount(RevealNext({ key: "bread//2/0" }));
          // Unmeasured rows cannot be ticked directly; tapping opens the custom amount form.
          s.click(HtmlLocator.role("checkbox", { name: "Koupit Chléb" }));
          const picker = dialog("Koupeno: Chléb");
          s.expect(picker).toExist();
          s.click(Locator.inside(picker, button("Zapsat nákup")));
          s.expect(
            Locator.inside(picker, Locator.text("Počet a obsah balení musí být kladná čísla.")),
          ).toExist();
          s.type(Locator.inside(picker, textbox("Obsah")), "1").type(
            Locator.inside(picker, combobox("Jednotka")),
            "ks",
          );
          s.expectMount(RevealOption({ key: "custom-size-unit-options" }));
          s.click(Locator.inside(picker, button("Zapsat nákup")));
          performed(s, { _tag: "Buy", item: "bread", unit: "ks", amount: 1, label: null });
          s.subscription(
            "client",
            Msg.ChangedClient({
              state: ready([
                milk,
                bread,
                op({ kind: "buy", item: "bread", unit: "ks", amount: 1, purchase: "pb" }),
              ]),
            }),
          );
          s.expectMount(RevealNext({ key: "milk/l/1/1" }));
          s.expect(HtmlLocator.role("list", { name: "Zbývá koupit" })).toHaveText(mentionsMilk);
          s.expect(HtmlLocator.role("region", { name: "V košíku" })).toHaveText(mentionsBread);
          s.click(HtmlLocator.role("checkbox", { name: "Koupit Mléko" }));
          performed(s, { _tag: "Buy", item: "milk", unit: "l", amount: 3, label: null });
          s.subscription(
            "client",
            Msg.ChangedClient({
              state: ready([
                milk,
                bread,
                op({ kind: "buy", item: "bread", unit: "ks", amount: 1, purchase: "pb" }),
                op({ kind: "buy", item: "milk", unit: "l", amount: 3, purchase: "pm" }),
              ]),
            }),
          );
          s.expectMount(RevealNext({ key: "done" }));
          s.expect(heading("Všechno koupeno")).toExist();
          s.expect(HtmlLocator.role("region", { name: "V košíku" })).toHaveText(mentionsMilk);
          s.expect(button("Dokončit nákup")).toExist();
          s.expect(button("Přidat položku")).toExist();
        }),
      ),
    ).resolves.toBeUndefined());

  test("row edits wait for valid input and autosave without closing or repeating", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.click(button("Upravit Mléko"));
          s.expect(button("Uložit")).toBeAbsent();
          const amount = textbox("Množství (l)");
          s.type(amount, "-1").resolve(EditDelay, Msg.EditPaused());
          s.expect(Locator.text("Množství musí být nezáporné číslo.")).toExist();
          s.expectNone();
          s.type(amount, "2").type(amount, "2,5").resolve(EditDelay, Msg.EditPaused());
          performed(s, {
            _tag: "Record",
            intent: { kind: "set", item: "milk", unit: "l", amount: 2.5 },
          });
          s.expect(amount).toHaveValue("2,5");
          s.click(button("Zavřít")).expectNone();
        }),
      ),
    ).resolves.toBeUndefined());

  test("a failed edit remains visible and closing retries the pending change", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.click(button("Upravit Mléko"))
            .type(textbox("Množství (l)"), "4")
            .resolve(EditDelay, Msg.EditPaused());
          const decoded = Schema.decodeUnknownOption(Schema.Struct({ origin: EditOrigin }))(
            s.pending.at(-1)?.command.args,
          );
          if (Option.isNone(decoded)) return yield* Effect.die("Missing edit origin");
          s.resolve(Perform, Msg.FailedEdit(decoded.value));
          s.expect(Locator.text("Změny se nepodařilo uložit.")).toExist();
          s.expect(textbox("Množství (l)")).toHaveValue("4");
          s.click(button("Zavřít"));
          performed(s, {
            _tag: "Record",
            intent: { kind: "set", item: "milk", unit: "l", amount: 4 },
          });
          s.expectNone();
        }),
      ),
    ).resolves.toBeUndefined());

  test("a delayed edit cannot restore a remotely removed row", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.click(button("Upravit Mléko")).type(textbox("Množství (l)"), "4");
          const removed = op({ kind: "remove", item: "milk", unit: "l" });
          s.subscription("client", Msg.ChangedClient({ state: ready([milk, removed]) }));
          s.resolve(EditDelay, Msg.EditPaused()).expectNone();
          s.expect(dialog("Mléko")).toBeAbsent();
        }),
      ),
    ).resolves.toBeUndefined());

  test("changing households cancels the pending amount", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.click(button("Upravit Mléko")).type(textbox("Množství (l)"), "9");
          s.subscription(
            "client",
            Msg.ChangedClient({ state: { ...ready([]), membership: "new" } }),
          );
          s.expectNone();
          s.expect(dialog("Mléko")).toBeAbsent();
        }),
      ),
    ).resolves.toBeUndefined());

  test("edits, moves and removes a row for this trip", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk, bread]));
          s.expectMount(RevealNext({ key: "bread//2/0" }));
          s.click(button("Upravit Mléko"));
          s.expect(dialog("Mléko")).toExist();
          s.expect(textbox("Množství (l)")).toHaveValue("3");
          s.type(textbox("Množství (l)"), "2,5").click(button("Zavřít"));
          performed(s, {
            _tag: "Record",
            intent: { kind: "set", item: "milk", unit: "l", amount: 2.5 },
          });
          s.click(button("Upravit Mléko")).click(button("↓ Posunout níž"));
          performed(s, { _tag: "Record", intent: { kind: "move", item: "milk", index: 1 } });
          s.click(button("Odebrat ze seznamu"));
          performed(s, { _tag: "Record", intent: { kind: "remove", item: "milk", unit: "l" } });
        }),
      ),
    ).resolves.toBeUndefined());

  test("syncs out of sight offline and names only a pending closure (S1, S2)", () =>
    expect(
      run(
        Effect.gen(function* () {
          const operations = [milk, op({ kind: "join" }), op({ kind: "finish", everyone: false })];
          const s = yield* open({ ...ready(operations), offline: true, pending: 2 });
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.expect(Locator.text(pendingClose)).toExist();
          s.expect(Locator.text("Offline")).toBeAbsent();
          s.expect(Locator.text("Čeká na odeslání")).toBeAbsent();
          s.expect(button("Synchronizovat")).toBeAbsent();
          s.subscription("client", Msg.ChangedClient({ state: ready(operations) }));
          s.expect(Locator.text(pendingClose)).toBeAbsent();
        }),
      ),
    ).resolves.toBeUndefined());
});

describe("purchases (L4–L9)", () => {
  const history: Operation[] = [
    op({ kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 1 }),
    op({ kind: "buy", item: "milk", unit: "l", amount: 12, purchase: "old", label: "12-pack" }),
    op({ kind: "finish", everyone: false }),
    by({ membership: "me", trip: 1 })({
      kind: "add",
      item: "milk",
      name: "Mléko",
      unit: "l",
      amount: 1,
    }),
  ];

  test("one usual size shows both amounts and records the pack on tap", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready(history));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.expect(Locator.text("1 l zbývá · 12-pack · 12 l obvykle")).toExist();
          s.click(HtmlLocator.role("checkbox", { name: "Koupit Mléko" }));
          performed(s, { _tag: "Buy", item: "milk", unit: "l", amount: 12, label: "12-pack" });
        }),
      ),
    ).resolves.toBeUndefined());

  test("a long press records a custom package for this item only", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.fire(HtmlLocator.role("checkbox", { name: "Koupit Mléko" }), "contextmenu", {
            button: 2,
            x: 0,
            y: 0,
            shift: false,
            ctrl: false,
            alt: false,
            meta: false,
            pointerType: "touch",
          });
          s.expect(dialog("Koupeno: Mléko")).toExist();
          s.click(button("Jiné množství nebo balení…"));
          const customUnit = Locator.inside(dialog("Koupeno: Mléko"), combobox("Jednotka"));
          s.click(customUnit);
          s.expectMount(RevealOption({ key: "custom-size-unit-options" }));
          s.keydown(customUnit, "Escape");
          s.type(textbox("Počet"), "12").type(textbox("Obsah"), "1").type(customUnit, "ml");
          s.expectMount(RevealOption({ key: "custom-size-unit-options" }));
          s.click(option("litr l · 1 000 ml"));
          s.type(textbox("Název balení (nepovinné)"), "12-pack");
          s.click(button("Zapsat nákup"));
          performed(s, { _tag: "Buy", item: "milk", unit: "l", amount: 12, label: "12-pack" });
        }),
      ),
    ).resolves.toBeUndefined());

  test("partial purchases leave the remainder and undo restores it", () =>
    expect(
      run(
        Effect.gen(function* () {
          const partial = op({ kind: "buy", item: "milk", unit: "l", amount: 1, purchase: "p1" });
          const s = yield* open(ready([milk, partial]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.expect(Locator.text("2 l")).toExist();
          s.expect(Locator.text("V košíku: 1 l")).toExist();
          s.click(button("Vrátit"));
          performed(s, { _tag: "Record", intent: { kind: "undo", purchase: "p1" } });
        }),
      ),
    ).resolves.toBeUndefined());

  test("joining makes a shopper; finishing reviews carryover (F1, F5)", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.expect(button("Dokončit nákup")).toBeAbsent();
          s.click(button("Přidat se k nákupu"));
          performed(s, { _tag: "Record", intent: { kind: "join" } });
          s.subscription(
            "client",
            Msg.ChangedClient({ state: ready([milk, op({ kind: "join" })]) }),
          );
          s.click(button("Dokončit nákup"));
          s.expect(dialog("Dokončit nákup")).toHaveText(carriesMilk);
          s.click(Locator.inside(dialog("Dokončit nákup"), button("Dokončit nákup")));
          performed(s, { _tag: "Record", intent: { kind: "finish", everyone: false } });
        }),
      ),
    ).resolves.toBeUndefined());

  test("a finished shopper can finish for everyone (F2, F3)", () =>
    expect(
      run(
        Effect.gen(function* () {
          const operations = [
            milk,
            by({ membership: "olena", trip: 0 })({ kind: "join" }),
            op({ kind: "join" }),
            op({ kind: "finish", everyone: false }),
          ];
          const s = yield* open(ready(operations));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.click(button("Dokončit za všechny"));
          s.expect(dialog("Dokončit za všechny")).toExist();
          s.click(Locator.inside(dialog("Dokončit za všechny"), button("Dokončit za všechny")));
          performed(s, { _tag: "Record", intent: { kind: "finish", everyone: true } });
        }),
      ),
    ).resolves.toBeUndefined());

  test("duplicate purchases ask once and record the choice (S4)", () =>
    expect(
      run(
        Effect.gen(function* () {
          const operations = [
            milk,
            op({ kind: "buy", item: "milk", unit: "l", amount: 1, purchase: "a" }),
            by({ membership: "olena", trip: 0 })({
              kind: "buy",
              item: "milk",
              unit: "l",
              amount: 1,
              purchase: "b",
            }),
          ];
          const s = yield* open(ready(operations));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.expect(Locator.text("Koupili jste totéž?")).toExist();
          s.click(button("Jeden nákup"));
          s.expectHas(Perform);
          expect(s.pending.at(-1)?.command.args).toMatchObject({
            action: { _tag: "Record", intent: { kind: "resolve", choice: "Jeden nákup" } },
          });
          s.resolve(Perform, Msg.SucceededAction({ action: "Record" }));
        }),
      ),
    ).resolves.toBeUndefined());
});

describe("recipes and planning (P0–P8, C0–C2)", () => {
  const recipe = op({
    kind: "recipe",
    recipe: "r1",
    base: "",
    name: "Bramboráky",
    ingredients: [{ item: "potato", name: "Brambory", unit: "kg", amount: 1 }],
  });

  test("an edit saves only changed fields, advances the base and stays open", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([recipe]));
          s.click(button("Plán")).click(button("Bramboráky")).click(button("Upravit"));
          s.expect(button("Uložit recept")).toBeAbsent();
          const name = textbox("Název jídla");
          s.type(name, " ").resolve(EditDelay, Msg.EditPaused());
          s.expect(Locator.text("Pojmenujte jídlo.")).toExist();
          s.expectNone();
          s.type(name, "Placky").resolve(EditDelay, Msg.EditPaused());
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "r1",
            base: recipe.id,
            name: "Placky",
            ingredients: null,
            photo: null,
          });
          const renamed = op({ kind: "recipe", recipe: "r1", base: recipe.id, name: "Placky" });
          s.subscription("client", Msg.ChangedClient({ state: ready([recipe, renamed]) }));
          s.type(textbox("Množství"), "2").resolve(EditDelay, Msg.EditPaused());
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "r1",
            base: renamed.id,
            name: null,
            ingredients: [{ item: "potato", name: "Brambory", unit: "kg", amount: 2 }],
            photo: null,
          });
          s.expect(name).toHaveValue("Placky");
          s.click(button("Zavřít")).expectNone();
        }),
      ),
    ).resolves.toBeUndefined());

  test("clearing an ingredient search does not remove a saved row", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([recipe]));
          s.click(button("Plán")).click(button("Bramboráky")).click(button("Upravit"));
          const field = combobox("Surovina");
          s.type(field, "B").expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.type(field, "").keydown(field, "Escape");
          s.resolve(EditDelay, Msg.EditPaused()).expectNone();
          s.expect(Locator.text("Vyberte surovinu.")).toExist();
        }),
      ),
    ).resolves.toBeUndefined());

  test("autosave never creates an ingredient until it is explicitly created", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([recipe]));
          s.click(button("Plán")).click(button("Bramboráky")).click(button("Upravit"));
          const field = combobox("Surovina");
          s.type(field, "Mrk").expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.resolve(EditDelay, Msg.EditPaused()).expectNone();
          s.type(field, "Mrkev").keydown(field, "Escape");
          s.resolve(EditDelay, Msg.EditPaused()).expectNone();
          s.expect(
            Locator.text("Vyberte „Mrkev“ ze seznamu, nebo přidejte novou surovinu."),
          ).toExist();
          s.focus(field).expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.click(option("+ Nová surovina „Mrkev“"));
          s.click(Locator.inside(dialog("Nová surovina"), button("Přidat surovinu")));
          s.resolve(EditDelay, Msg.EditPaused());
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "r1",
            base: recipe.id,
            name: null,
            photo: null,
            ingredients: [{ item: "", name: "Mrkev", unit: "kg", amount: 1 }],
          });
          const created = op({
            kind: "recipe",
            recipe: "r1",
            base: recipe.id,
            ingredients: [{ item: "carrot", name: "Mrkev", unit: "kg", amount: 1 }],
          });
          s.subscription("client", Msg.ChangedClient({ state: ready([recipe, created]) }));
          // The created item is referenced from now on, never created twice.
          s.type(textbox("Množství"), "2").resolve(EditDelay, Msg.EditPaused());
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "r1",
            base: created.id,
            name: null,
            photo: null,
            ingredients: [{ item: "carrot", name: "Mrkev", unit: "kg", amount: 2 }],
          });
          s.click(button("Zavřít")).expectNone();
        }),
      ),
    ).resolves.toBeUndefined());

  test("a valid rename saves even while an ingredient quantity is invalid", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([recipe]));
          s.click(button("Plán")).click(button("Bramboráky")).click(button("Upravit"));
          s.type(textbox("Množství"), "-1")
            .type(textbox("Název jídla"), "Placky")
            .resolve(EditDelay, Msg.EditPaused());
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "r1",
            base: recipe.id,
            name: "Placky",
            photo: null,
            ingredients: null,
          });
          s.expect(Locator.text("Množství musí být nezáporné číslo.")).toExist();
          s.type(textbox("Množství"), "1").resolve(EditDelay, Msg.EditPaused()).expectNone();
        }),
      ),
    ).resolves.toBeUndefined());

  test("leaving the plan flushes local edits without overwriting a remote rename", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([recipe]));
          s.click(button("Plán")).click(button("Bramboráky")).click(button("Upravit"));
          const remote = op({ kind: "recipe", recipe: "r1", base: recipe.id, name: "Placky" });
          s.subscription("client", Msg.ChangedClient({ state: ready([recipe, remote]) }));
          s.type(textbox("Množství"), "2").click(button("Seznam"));
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "r1",
            base: remote.id,
            name: null,
            photo: null,
            ingredients: [{ item: "potato", name: "Brambory", unit: "kg", amount: 2 }],
          });
          s.expectNone();
        }),
      ),
    ).resolves.toBeUndefined());

  test("creates the first recipe with a new household item through the modal (P0, P8)", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([]));
          s.click(button("Plán"));
          s.expect(
            Locator.text("Domácnost zatím nemá žádné recepty. Vytvořte první jídlo."),
          ).toExist();
          s.click(button("+ Nový recept"));
          s.type(textbox("Název jídla"), "Bramboráky")
            .type(combobox("Surovina"), "Brambory")
            .expectMount(RevealOption({ key: "ingredient-0-options" }))
            .type(textbox("Množství"), "1")
            .type(combobox("Jednotka"), "kg");
          s.expectMount(RevealOption({ key: "unit-0-options" }));
          // Typing alone never creates an ingredient on save.
          s.click(button("Uložit recept"));
          s.expect(
            Locator.text("Vyberte „Brambory“ ze seznamu, nebo přidejte novou surovinu."),
          ).toExist();
          s.expectNone();
          s.focus(combobox("Surovina"));
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.click(option("+ Nová surovina „Brambory“"));
          const modal = dialog("Nová surovina");
          s.expect(modal).toExist();
          s.expect(modal).toHaveAttribute("closedby", "any");
          s.expect(modal).toHaveAttribute("class", bottomDrawerClass);
          s.expect(modal).toHaveAttribute("class", fullPhoneModalClass);
          s.expect(modal).toHaveAttribute("class", tabletCenteredClass);
          s.expect(modal).toHaveAttribute("class", tabletMaxWidthClass);
          s.click(Locator.inside(modal, button("Přidat surovinu")));
          s.expect(modal).toBeAbsent();
          // Staged until recipe save.
          s.expectNone();
          s.click(button("Uložit recept"));
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "",
            base: "",
            name: "Bramboráky",
            photo: null,
            ingredients: [{ item: "", name: "Brambory", unit: "kg", amount: 1 }],
          });
        }),
      ),
    ).resolves.toBeUndefined());

  const ingredient = combobox("Surovina");
  const household = HtmlLocator.role("listbox", { name: "Položky domácnosti" });
  /** Opens a new recipe named Lívance on a household that knows milk and bread. */
  const newRecipe = Effect.map(open(ready([milk, bread])), (s) =>
    s
      .expectMount(RevealNext({ key: "bread//2/0" }))
      .click(button("Plán"))
      .click(button("+ Nový recept"))
      .type(textbox("Název jídla"), "Lívance"),
  );

  test("ingredient lookup shows household items on focus and picks one by identity (P0)", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* newRecipe;
          s.type(textbox("Množství"), "2").type(combobox("Jednotka"), "l");
          s.expectMount(RevealOption({ key: "unit-0-options" }));
          s.expect(ingredient).toHaveAttribute("aria-expanded", "false");
          s.focus(ingredient);
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.expect(ingredient).toHaveAttribute("aria-expanded", "true");
          s.expect(option("Chléb")).toExist();
          s.expect(option("Mléko")).toExist();
          s.type(ingredient, "ml");
          s.expect(option("Chléb")).toBeAbsent();
          s.expect(option("+ Nová surovina „ml“")).toExist();
          s.click(option("Mléko"));
          s.expect(household).toBeAbsent();
          s.expect(ingredient).toHaveValue("Mléko");
          s.expect(textbox("Množství")).toHaveValue("2");
          s.expect(combobox("Jednotka")).toHaveValue("l");
          s.click(button("Uložit recept"));
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "",
            base: "",
            name: "Lívance",
            photo: null,
            ingredients: [{ item: "milk", name: "Mléko", unit: "l", amount: 2 }],
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("ingredient lookup works from the keyboard and requires an explicit selection", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* newRecipe;
          s.focus(ingredient);
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.type(ingredient, "mlé").keydown(ingredient, "ArrowDown");
          s.expectMount(RevealOption({ key: "milk" }));
          s.expect(ingredient).toHaveAttribute("aria-activedescendant", "ingredient-0-option-0");
          s.expect(option("Mléko")).toHaveAttribute("aria-selected", "true");
          s.keydown(ingredient, "Escape");
          s.expect(household).toBeAbsent();
          s.expect(dialog("Nový recept")).toExist();
          s.keydown(ingredient, "ArrowUp");
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.expectMount(RevealOption({ key: "" }));
          s.expect(option("+ Nová surovina „mlé“")).toHaveAttribute("aria-selected", "true");
          s.keydown(ingredient, "ArrowDown");
          s.expectMount(RevealOption({ key: "milk" }));
          s.keydown(ingredient, "Enter");
          s.expect(household).toBeAbsent();
          s.expect(ingredient).toHaveValue("Mléko");
          // Typing an existing name offers no duplicate and still requires picking it explicitly.
          s.type(ingredient, "chleb");
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.expect(option("Chléb")).toExist();
          s.expect(option("+ Nová surovina „chleb“")).toBeAbsent();
          s.click(button("Uložit recept"));
          s.expect(
            Locator.text("Vyberte „chleb“ ze seznamu, nebo přidejte novou surovinu."),
          ).toExist();
          s.expectNone();
          s.focus(ingredient);
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.click(option("Chléb"));
          s.click(button("Uložit recept"));
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "",
            base: "",
            name: "Lívance",
            photo: null,
            ingredients: [{ item: "bread", name: "Chléb", unit: "", amount: null }],
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("a new ingredient is created via the modal and staged until save", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* newRecipe;
          s.type(ingredient, "  Koriandr ");
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.click(option("+ Nová surovina „Koriandr“"));
          const modal = dialog("Nová surovina");
          s.expect(Locator.inside(modal, textbox("Název"))).toHaveValue("Koriandr");
          s.click(Locator.inside(modal, button("Přidat surovinu")));
          s.expect(modal).toBeAbsent();
          s.expectNone();
          s.expect(ingredient).toHaveValue("Koriandr");
          // Restored focus after closing the modal must not reopen the floating listbox.
          s.focus(ingredient);
          s.expect(household).toBeAbsent();
          s.expect(Locator.text("Nová surovina, uloží se s receptem.")).toBeAbsent();
          s.click(button("Uložit recept"));
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "",
            base: "",
            name: "Lívance",
            photo: null,
            ingredients: [
              {
                item: "",
                name: "Koriandr",
                unit: "",
                amount: null,
              },
            ],
          });
        }),
      ),
    ).resolves.toBeUndefined());

  const photoDialog = dialog("Fotka jídla");
  const inPhoto = (name: string) => Locator.inside(photoDialog, button(name));
  const sentSource = Schema.decodeUnknownOption(Schema.Struct({ source: PhotoSource }));
  /** The source the newest PhotoWork run was issued with. */
  const photoSource = (s: Scene) => {
    s.expectHas(PhotoWork);
    return Option.getOrUndefined(sentSource(s.pending.at(-1)?.command.args))?.source;
  };
  const withPhoto = op({
    kind: "recipe",
    recipe: "r1",
    base: "",
    name: "Bramboráky",
    photo: "old",
    ingredients: [{ item: "potato", name: "Brambory", unit: "kg", amount: 1 }],
  });
  /** Opens the editor of a recipe that already has a photo. */
  const editPhotographed = Effect.map(open(ready([withPhoto])), (s) =>
    s.click(button("Plán")).click(button("Bramboráky")).click(button("Upravit")),
  );

  test("a generated photo previews in the tile and is saved with the recipe (user uploads retired)", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* newRecipe;
          s.expect(button("Přidat fotku jídla")).toHaveAttribute("aria-haspopup", "dialog");
          s.click(button("Přidat fotku jídla"));
          s.expect(photoDialog).toExist();
          expect(HtmlLocator.dialogState(s.get(photoDialog))).toBe("modal");
          s.expect(photoDialog).toHaveAttribute("closedby", "any");
          s.expect(photoDialog).toHaveAttribute("class", bottomDrawerClass);
          s.expect(photoDialog).toHaveAttribute("class", drawerSheetCorners);
          // Unrelated dialogs keep the centered modal presentation without light-dismiss.
          s.expect(dialog("Nový recept")).toHaveAttribute("closedby", false);
          s.expect(dialog("Nový recept")).toHaveAttribute("class", centeredDialogClass);
          // User upload and camera buttons are retired.
          s.expect(inPhoto("Nahrát obrázek")).toBeAbsent();
          s.expect(inPhoto("Vyfotit")).toBeAbsent();
          s.click(inPhoto("Vygenerovat obrázek")).click(inPhoto("Odeslat a vygenerovat"));
          expect(photoSource(s)).toEqual({
            _tag: "Generated",
            dish: { name: "Lívance", ingredients: [] },
          });
          s.expect(photoDialog).toBeAbsent();
          s.expect(button("Přidat fotku jídla")).toBeDisabled();
          s.expect(Locator.text("Obrázek se generuje…")).toExist();
          s.click(button("Uložit recept"));
          s.expect(Locator.text("Počkejte, než se fotka uloží do fronty.")).toExist();
          s.resolve(
            PhotoWork,
            Msg.UploadedPhoto({ attached: false, photo: "p1", preview: "blob:one" }),
          );
          s.expect(button("Změnit fotku jídla")).toBeDisabled(false);
          s.expect(
            Locator.inside(button("Změnit fotku jídla"), Locator.tag("img")),
          ).toHaveAttribute("src", "blob:one");
          s.click(button("Uložit recept"));
          s.expectHas(ReleasePreview);
          s.resolve(ReleasePreview, Component.noop);
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "",
            base: "",
            name: "Lívance",
            photo: "p1",
            ingredients: [],
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("generation asks first, names what is sent and keeps the old photo on failure", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* editPhotographed;
          s.expect(
            Locator.inside(button("Změnit fotku jídla"), Locator.tag("img")),
          ).toHaveAttribute("src", "/api/photos/old");
          s.click(button("Změnit fotku jídla")).click(inPhoto("Vygenerovat obrázek"));
          s.expect(photoDialog).toHaveText(sendsOnlyNames);
          s.expect(Locator.inside(photoDialog, Locator.text("Brambory"))).toExist();
          s.expectNone();
          s.click(inPhoto("Odeslat a vygenerovat"));
          expect(photoSource(s)).toEqual({
            _tag: "Generated",
            dish: { name: "Bramboráky", ingredients: ["Brambory"] },
          });
          s.expect(Locator.text("Obrázek se generuje…")).toExist();
          s.resolve(PhotoWork, Msg.FailedGeneratePhoto({ reason: "busy" }));
          s.expect(dialog("Upravit recept")).toHaveText(generatorBusy);
          s.expect(
            Locator.inside(button("Změnit fotku jídla"), Locator.tag("img")),
          ).toHaveAttribute("src", "/api/photos/old");
          // Nothing retries on its own.
          s.expectNone();
          s.click(button("Zavřít"));
          s.expectNone();
        }),
      ),
    ).resolves.toBeUndefined());

  test("generation needs a dish name and a cancelled one stops waiting", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* newRecipe;
          s.type(textbox("Název jídla"), "  ");
          s.click(button("Přidat fotku jídla")).click(inPhoto("Vygenerovat obrázek"));
          s.expect(Locator.text("Nejdřív pojmenujte jídlo.")).toExist();
          s.expect(inPhoto("Odeslat a vygenerovat")).toBeAbsent();
          s.click(inPhoto("Zpět"));
          s.expect(inPhoto("Vygenerovat obrázek")).toExist();
          s.expect(inPhoto("Vyfotit")).toBeAbsent();
          s.expect(inPhoto("Nahrát obrázek")).toBeAbsent();
          s.fire(photoDialog, "cancel", { cancelable: true });
          s.expect(photoDialog).toBeAbsent();
          s.expect(dialog("Nový recept")).toExist();
          // A browser-forced close while open still settles the drawer without closing the editor.
          s.click(button("Přidat fotku jídla"));
          s.expect(photoDialog).toExist();
          s.fire(photoDialog, "close", { returnValue: "" });
          s.expect(photoDialog).toBeAbsent();
          s.expect(dialog("Nový recept")).toExist();
          s.type(textbox("Název jídla"), "Lívance");
          s.click(button("Přidat fotku jídla")).click(inPhoto("Vygenerovat obrázek"));
          s.click(inPhoto("Odeslat a vygenerovat"));
          s.expectHas(PhotoWork);
          s.click(button("Zrušit generování obrázku"));
          s.expect(button("Přidat fotku jídla")).toBeDisabled(false);
          // The request stops; nothing it would have answered reaches the editor.
          expect(Arr.map(s.interrupted, (command) => command.name)).toEqual(["namko/PhotoWork"]);
          s.expectNone();
          s.click(button("Uložit recept"));
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "",
            base: "",
            name: "Lívance",
            photo: null,
            ingredients: [],
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("enrichment manifest supplies localized names and cached variant URLs, while renames show immediately", () =>
    expect(
      run(
        Effect.gen(function* () {
          const sha = Str.repeat(64)("a");
          const s = yield* open(ready([withPhoto]));
          s.subscription(
            "enrichment",
            Msg.ChangedEnrichment({
              manifest: {
                revision: 2,
                locales: ["cs", "uk"],
                entities: {
                  "recipe:r1": {
                    conceptId: "c-r1",
                    source: "auto",
                    status: "ready",
                    sharedCount: 1,
                  },
                },
                concepts: {
                  "c-r1": {
                    id: "c-r1",
                    kind: "recipe",
                    slug: "bramboraky",
                    variants: {
                      hero: { sha256: sha, contentType: "image/webp", width: 1200, height: 800 },
                    },
                  },
                },
                translations: {
                  "recipe:r1": { cs: "Domácí bramboráky", uk: "Деруни" },
                },
                translationMeta: {
                  "recipe:r1": { sourceText: "Bramboráky", sourceLocale: "uk" },
                },
              },
              blobs: { [sha]: "blob:hero-1" },
            }),
          );
          s.click(button("Plán"));
          s.expect(button("Domácí bramboráky")).toExist();
          s.expect(Locator.tag("img")).toHaveAttribute("src", "blob:hero-1");

          // Renaming the recipe immediately overrides the stale translation before re-analysis runs.
          s.subscription(
            "client",
            Msg.ChangedClient({
              state: ready([
                withPhoto,
                op({
                  kind: "recipe",
                  recipe: "r1",
                  base: withPhoto.id,
                  name: "Křupavé bramboráky",
                  ingredients: [],
                }),
              ]),
            }),
          );
          s.expect(button("Křupavé bramboráky")).toExist();
        }),
      ),
    ).resolves.toBeUndefined());

  test("selecting a dish plans one batch and the multiplier rescales it (P1, P4)", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([recipe]));
          s.click(button("Plán"));
          s.click(button("Přidat Bramboráky do dalšího nákupu"));
          performed(s, { _tag: "Plan", recipe: "r1" });
          s.subscription(
            "client",
            Msg.ChangedClient({
              state: ready([
                recipe,
                op({ kind: "plan", recipe: "r1", batch: "b1", multiplier: 1 }),
              ]),
            }),
          );
          s.click(
            Locator.inside(
              HtmlLocator.role("group", { name: "Velikost dávky Bramboráky" }),
              button("½×"),
            ),
          );
          performed(s, {
            _tag: "Record",
            intent: { kind: "plan", recipe: "r1", batch: "b1", multiplier: 0.5 },
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("the kitchen check adds only selected shortages (P5, P7)", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(
            ready([recipe, op({ kind: "plan", recipe: "r1", batch: "b1", multiplier: 1 })]),
          );
          s.click(button("Plán")).click(button("Kontrola v kuchyni"));
          const kitchen = dialog("Co doma chybí?");
          s.expect(kitchen).toExist();
          s.expect(button("Pokračovat (0)")).toBeDisabled();
          s.click(button("Brambory · 1 kg"));
          s.expect(button("Brambory · 1 kg")).toHaveAttribute("aria-pressed", "true");
          s.click(button("Pokračovat (1)"));
          s.expect(dialog("Kolik koupit")).toExist();
          s.type(textbox("Koupit kvůli receptům (kilogram)"), "0,5");
          s.click(button("Přidat na seznam"));
          performed(s, {
            _tag: "Record",
            intent: {
              kind: "check",
              item: "potato",
              name: "Brambory",
              unit: "kg",
              amount: 0.5,
              share: 0.5,
              expected: 1,
            },
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("cooking keeps batches until marked cooked and dismisses missing items (C1, C2)", () =>
    expect(
      run(
        Effect.gen(function* () {
          const operations = [
            recipe,
            op({ kind: "plan", recipe: "r1", batch: "b1", multiplier: 1 }),
            op({
              kind: "check",
              item: "potato",
              name: "Brambory",
              unit: "kg",
              amount: 1,
              share: 1,
              expected: 1,
            }),
            op({ kind: "join" }),
            op({ kind: "finish", everyone: false }),
          ];
          const s = yield* open(ready(operations));
          s.expectMount(RevealNext({ key: "potato/kg/1/0" }));
          s.click(button("Vaříme"));
          s.expect(Locator.text("Chybí: 1")).toExist();
          s.click(button("Bramboráky 1×"));
          s.expect(dialog("Bramboráky 1×")).toHaveText(potatoShare);
          s.click(button("Nechybí"));
          performed(s, {
            _tag: "Record",
            intent: { kind: "dismiss", batch: "b1", item: "potato" },
          });
          s.click(button("Označit jako uvařené"));
          performed(s, { _tag: "Record", intent: { kind: "cook", batch: "b1" } });
        }),
      ),
    ).resolves.toBeUndefined());
});

describe("restock (R0–R3)", () => {
  test("explains learning, searches history and re-adds a past purchase into L2", () =>
    expect(
      run(
        Effect.gen(function* () {
          const operations = [
            op({ kind: "add", item: "y", name: "Jogurt", unit: "ks", amount: 2 }),
            op({ kind: "buy", item: "y", unit: "ks", amount: 2, purchase: "py" }),
            op({ kind: "finish", everyone: false }),
          ];
          const s = yield* open(ready(operations));
          s.click(button("Dochází"));
          s.expect(Locator.text("Návrhy se naučí z opakovaných nákupů")).toExist();
          s.type(HtmlLocator.role("searchbox", { name: "Hledat v historii" }), "jog");
          s.click(button("Znovu přidat Jogurt"));
          s.expect(combobox("Položka")).toHaveValue("Jogurt");
          s.expect(textbox("Množství")).toHaveValue("2");
          s.expect(combobox("Jednotka")).toHaveValue("ks");
        }),
      ),
    ).resolves.toBeUndefined());
});

describe("household (H1–H6)", () => {
  const filip: Members["members"][number] = {
    membership: "me",
    email: "filip@example.com",
    name: "Filip",
    parent: null,
    root: true,
    removable: false,
  };
  const olena: Members["members"][number] = {
    membership: "olena",
    email: "olena@example.com",
    name: "Olena",
    parent: "me",
    root: false,
    removable: true,
  };
  const marta: Members["members"][number] = {
    membership: "marta",
    email: "marta@example.com",
    name: "Marta",
    parent: "olena",
    root: false,
    removable: true,
  };
  const members: Members = {
    me: "me",
    members: [filip, olena, marta],
    requests: [{ id: "q1", email: "petr@example.com", name: "Petr" }],
    invitations: [{ email: "jana@example.com", inviter: "olena" }],
  };

  const household = (state: ClientState) =>
    Effect.map(open(state), (s) => {
      s.click(button("Domácnost"));
      s.expectHas(Perform);
      s.resolve(Perform, Msg.LoadedMembers({ members }));
      return s;
    });

  test("shows the invitation tree and decides requests (H1, H3)", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* household(ready([]));
          s.expect(Locator.text("Zakladatel")).toExist();
          s.expect(installLink).toExist();
          switchesToUkrainian(s);
          s.click(button("Schválit Petr"));
          performed(s, { _tag: "Decide", request: "q1", decision: "approve" });
          s.expectHas(Perform);
          s.resolve(Perform, Msg.LoadedMembers({ members: { ...members, requests: [] } }));
          s.expect(button("Schválit Petr")).toBeAbsent();
        }),
      ),
    ).resolves.toBeUndefined());

  test("invites an address and explains invalid and duplicate ones (H2, H6)", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* household(ready([]));
          const email = HtmlLocator.role("textbox", { name: "E-mail Google účtu" });
          s.type(email, "not-an-email").click(button("Pozvat"));
          s.expect(HtmlLocator.role("alert")).toHaveText(
            "Zadejte platnou e-mailovou adresu Google.",
          );
          s.type(email, "Olena@Example.com").click(button("Pozvat"));
          s.expectHas(Perform);
          expect(s.pending.at(-1)?.command.args).toEqual({
            action: { _tag: "Invite", email: "olena@example.com" },
          });
          s.resolve(
            Perform,
            Msg.FailedAction({ action: "Invite", reason: "duplicate", detail: "duplicate" }),
          );
          s.expect(HtmlLocator.role("alert")).toHaveText(alreadyMember);
          s.expect(email).toHaveValue("Olena@Example.com");
        }),
      ),
    ).resolves.toBeUndefined());

  test("removal names reparenting and cancelled invitations, and needs a connection (H4)", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* household(ready([]));
          s.click(button("Odebrat Olena"));
          s.expect(dialog("Odebrat Olena")).toHaveText(martaMoves);
          s.expect(dialog("Odebrat Olena")).toHaveText(janaInvitation);
          s.click(Locator.inside(dialog("Odebrat Olena"), button("Odebrat")));
          performed(s, { _tag: "Remove", target: "olena" });
          s.expectHas(Perform);
          s.resolve(
            Perform,
            Msg.LoadedMembers({
              members: {
                ...members,
                members: [filip, { ...marta, parent: "me" }],
                invitations: [],
              },
            }),
          );
          s.expect(button("Odebrat Olena")).toBeAbsent();
          s.expect(button("Odebrat Marta")).toExist();
        }),
      ),
    ).resolves.toBeUndefined());

  test("offline household decisions wait for the server", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* household({ ...ready([]), offline: true });
          s.expect(Locator.text("Jste offline. Změny členství počkají na připojení.")).toExist();
          s.click(button("Schválit Petr"));
          s.expect(HtmlLocator.role("alert")).toHaveText(needsConnection);
        }),
      ),
    ).resolves.toBeUndefined());

  test("household AI settings display spend, toggle automation and Gemini fallback, and update cap", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([]));
          const aiSettings = {
            month: "2026-12",
            spentMicrousd: 1_250_000,
            settings: {
              enabled: true,
              geminiFallback: true,
              monthlyCapMicrousd: 10_000_000,
              locales: ["cs", "uk"],
            },
          };
          s.click(button("Domácnost"));
          s.expectHas(Perform);
          s.resolve(Perform, Msg.LoadedMembers({ members, aiSettings }));
          s.expect(Locator.text("Útrata za 2026-12: $1.25 / $10.00 · Jazyky: cs, uk")).toExist();

          s.click(button("Automatické generování: Zapnuto"));
          s.expectHas(Perform);
          expect(s.pending.at(-1)?.command.args).toEqual({
            action: { _tag: "UpdateAiSettings", enabled: false },
          });
          s.resolve(
            Perform,
            Msg.LoadedAiSettings({
              settings: { ...aiSettings, settings: { ...aiSettings.settings, enabled: false } },
            }),
          );
          s.expect(button("Automatické generování: Pozastaveno")).toExist();

          s.click(button("Záložní Gemini: Zapnuto"));
          s.expectHas(Perform);
          expect(s.pending.at(-1)?.command.args).toEqual({
            action: { _tag: "UpdateAiSettings", geminiFallback: false },
          });
          s.resolve(
            Perform,
            Msg.LoadedAiSettings({
              settings: {
                ...aiSettings,
                settings: { ...aiSettings.settings, enabled: false, geminiFallback: false },
              },
            }),
          );
          s.expect(button("Záložní Gemini: Vypnuto")).toExist();

          s.type(textbox("Měsíční limit (USD)"), "7.50").click(button("Uložit"));
          s.expectHas(Perform);
          expect(s.pending.at(-1)?.command.args).toEqual({
            action: { _tag: "UpdateAiSettings", monthlyCapMicrousd: 7_500_000 },
          });
          s.resolve(
            Perform,
            Msg.LoadedAiSettings({
              settings: {
                ...aiSettings,
                settings: {
                  ...aiSettings.settings,
                  enabled: false,
                  geminiFallback: false,
                  monthlyCapMicrousd: 7_500_000,
                },
              },
            }),
          );
          s.expect(Locator.text("Útrata za 2026-12: $1.25 / $7.50 · Jazyky: cs, uk")).toExist();
        }),
      ),
    ).resolves.toBeUndefined());
});
