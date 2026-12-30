import { describe, expect, test } from "bun:test";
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
import { by, op, ready, yesterday } from "./fixtures";

const { components } = await load();
const { Msg } = await import("../src/app/messages");
const { EditDelay } = await import("../src/app/autosave");
const { Perform } = await import("../src/app/perform");
const { DismissBackdrop, RevealNext, RevealOption } = await import("../src/ui/reveal.etsx");
const { ChooseLanguage } = await import("../src/ui/language");

const mentionsMilk = /Mléko/;
const mentionsBread = /Chléb/;
const alreadyMember = /už je členem/;
const martaMoves = /Pod Filip přejdou: Marta/;
const janaInvitation = /jana@example.com/;
const oneUnsent = /Počet neodeslaných změn: 1\./;
const twoUnsent = /Počet neodeslaných změn: 2\./;
const needsConnection = /vyžaduje připojení/;
const centeredDialogClass = /\bm-auto\b/;
const twoLitrePacks = /2 × 1 l/;
const tablespoon = /lžíce/;
const moreUnits = /Další jednotky/;
const packContents = /obsah jednoho balení/;
const cupContents = /obsah jednoho kelímku/;
const positiveCups = /Počet kelímků musí být kladné celé číslo/;
const positivePacks = /Počet balení musí být kladné celé číslo/;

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
const rowAmount = (name: string) => Locator.inside(dialog(name), textbox("Množství"));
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
      s.click(button("Nákup"));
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

/** Acknowledges several Perform commands sent together, in order. */
const performedAll = (s: Scene, actions: readonly Action[]) => {
  const sent = Arr.flatMap(s.pending, (pending) => {
    const decoded = Option.getOrUndefined(sentAction(pending.command.args));
    return decoded === undefined ? [] : [decoded.action];
  });
  const matches =
    sent.length === actions.length &&
    Arr.every(sent, (action, i) => {
      const expected = actions[i];
      return expected !== undefined && sameAction(action, expected);
    });
  if (!matches)
    throw new Error(`Expected ${actions.length} matching actions, received ${sent.length}`);
  for (const action of actions) s.resolve(Perform, Msg.SucceededAction({ action: action._tag }));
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
          s.click(button("Nákup"));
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
          s.type(unit, "lístek");
          s.expectMount(RevealOption({ key: "shopping-unit-options" }));
          s.click(option("+ Přidat „lístek“"));
          s.expect(unit).toHaveValue("lístek");
          s.click(button("Přidat položku"));
          performed(s, {
            _tag: "AddItem",
            item: null,
            name: "Bobkový list",
            unit: "lístek",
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
          // A new entry starts at one piece.
          performed(s, { _tag: "AddItem", item: "milk", name: "Mléko", unit: "ks", amount: 1 });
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
          s.expect(Locator.text("Koupeno 2 z 2")).toExist();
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
          const amount = rowAmount("Mléko");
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
            .type(rowAmount("Mléko"), "4")
            .resolve(EditDelay, Msg.EditPaused());
          const decoded = Schema.decodeUnknownOption(Schema.Struct({ origin: EditOrigin }))(
            s.pending.at(-1)?.command.args,
          );
          if (Option.isNone(decoded)) return yield* Effect.die("Missing edit origin");
          s.resolve(Perform, Msg.FailedEdit(decoded.value));
          s.expect(Locator.text("Změny se nepodařilo uložit.")).toExist();
          s.expect(rowAmount("Mléko")).toHaveValue("4");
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
          s.click(button("Upravit Mléko")).type(rowAmount("Mléko"), "4");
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
          s.click(button("Upravit Mléko")).type(rowAmount("Mléko"), "9");
          s.subscription(
            "client",
            Msg.ChangedClient({ state: { ...ready([]), membership: "new" } }),
          );
          performed(s, { _tag: "LoadMembers" });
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
          s.expect(rowAmount("Mléko")).toHaveValue("3");
          s.type(rowAmount("Mléko"), "2,5").click(button("Zavřít"));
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

  test("syncs out of sight offline", () =>
    expect(
      run(
        Effect.gen(function* () {
          const operations = [milk];
          const s = yield* open({ ...ready(operations), offline: true, pending: 1 });
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.expect(Locator.text("Offline")).toBeAbsent();
          s.expect(Locator.text("Čeká na odeslání")).toBeAbsent();
          s.expect(button("Synchronizovat")).toBeAbsent();
          s.subscription("client", Msg.ChangedClient({ state: ready(operations) }));
        }),
      ),
    ).resolves.toBeUndefined());
});

describe("shopping quantities", () => {
  const units = HtmlLocator.role("listbox", { name: "Jednotky domácnosti" });

  test("a new item starts at one piece and lists every unit behind More units", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([]));
          const unit = combobox("Jednotka");
          s.expect(textbox("Množství")).toHaveValue("1");
          s.expect(unit).toHaveValue("ks");
          s.click(unit);
          s.expectMount(RevealOption({ key: "shopping-unit-options" }));
          s.expect(option("Další jednotky…")).toExist();
          s.expect(Locator.inside(units, Locator.text("lžíce", { exact: false }))).toBeAbsent();
          s.click(option("Další jednotky…"));
          s.expect(units).toHaveText(tablespoon);
          s.expect(units).toHaveText(moreUnits);
          s.keydown(unit, "Escape");
          s.click(unit);
          s.expectMount(RevealOption({ key: "shopping-unit-options" }));
          s.expect(Locator.inside(units, Locator.text("lžíce", { exact: false }))).toBeAbsent();
          s.type(unit, "lzi");
          s.expect(units).toHaveText(tablespoon);
        }),
      ),
    ).resolves.toBeUndefined());

  test("pieces tick at once and read as a bare count, a single piece as just its name", () =>
    expect(
      run(
        Effect.gen(function* () {
          const card = op({ kind: "add", item: "card", name: "Přání", unit: "ks", amount: 1 });
          const books = op({
            kind: "add",
            item: "books",
            name: "Omalovánky",
            unit: "ks",
            amount: 2,
          });
          const s = yield* open(ready([card, books]));
          s.expectMount(RevealNext({ key: "books/ks/2/0" }));
          const list = HtmlLocator.role("list", { name: "Zbývá koupit" });
          s.expect(Locator.inside(list, Locator.text("ks", { exact: false }))).toBeAbsent();
          s.expect(Locator.inside(list, Locator.text("2"))).toExist();
          s.click(HtmlLocator.role("checkbox", { name: "Koupit Omalovánky" }));
          performed(s, { _tag: "Buy", item: "books", unit: "ks", amount: 2, label: null });
        }),
      ),
    ).resolves.toBeUndefined());

  test("the row editor moves a row to the unit picked from its shortlist", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.click(button("Upravit Mléko"));
          const unit = Locator.inside(dialog("Mléko"), combobox("Jednotka"));
          s.expect(unit).toHaveValue("l");
          s.type(rowAmount("Mléko"), "2").type(unit, "balení");
          s.expectMount(RevealOption({ key: "row-unit-options" }));
          s.click(option("balení"));
          performedAll(s, [
            { _tag: "Record", intent: { kind: "remove", item: "milk", unit: "l" } },
            {
              _tag: "Record",
              intent: { kind: "add", item: "milk", name: "Mléko", unit: "balení", amount: 2 },
            },
          ]);
        }),
      ),
    ).resolves.toBeUndefined());

  test("an unmeasured legacy row stays unmeasured in the editor", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([bread]));
          s.expectMount(RevealNext({ key: "bread//1/0" }));
          s.click(button("Upravit Chléb"));
          s.expect(rowAmount("Chléb")).toHaveValue("");
          s.expect(Locator.inside(dialog("Chléb"), combobox("Jednotka"))).toHaveValue("");
          s.click(button("Zavřít"));
          s.expectNone();
        }),
      ),
    ).resolves.toBeUndefined());

  const packs = [
    ...yesterday([
      op({ kind: "add", item: "milk", name: "Mléko", unit: "balení", amount: 1 }),
      op({
        kind: "buy",
        item: "milk",
        unit: "balení",
        amount: 1,
        purchase: "old",
        pack: { amount: 1, unit: "l" },
      }),
    ]),

    by({ membership: "me", trip: 1 })({
      kind: "add",
      item: "milk",
      name: "Mléko",
      unit: "balení",
      amount: 2,
    }),
  ];
  const picker = dialog("Koupeno: Mléko");
  const tapMilk = (s: Scene) => {
    s.click(HtmlLocator.role("checkbox", { name: "Koupit Mléko" }));
    s.expect(picker).toExist();
  };

  test("a pack row asks how many packs and offers sizes bought before", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready(packs));
          s.expectMount(RevealNext({ key: "milk/balení/1/0" }));
          tapMilk(s);
          s.expect(Locator.inside(picker, textbox("Počet balení"))).toHaveValue("2");
          s.click(Locator.inside(picker, button("1 l")));
          performed(s, {
            _tag: "Buy",
            item: "milk",
            unit: "balení",
            amount: 2,
            label: null,
            pack: { amount: 1, unit: "l" },
          });
          tapMilk(s);
          s.type(Locator.inside(picker, textbox("Počet balení")), "1")
            .type(Locator.inside(picker, textbox("Jiný obsah")), "500")
            .type(Locator.inside(picker, combobox("Jednotka")), "ml");
          s.expectMount(RevealOption({ key: "pack-size-unit-options" }));
          s.click(Locator.inside(picker, button("Zapsat nákup")));
          performed(s, {
            _tag: "Buy",
            item: "milk",
            unit: "balení",
            amount: 1,
            label: null,
            pack: { amount: 500, unit: "ml" },
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("a pack size can be skipped but the count must be positive", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready(packs));
          s.expectMount(RevealNext({ key: "milk/balení/1/0" }));
          tapMilk(s);
          s.click(Locator.inside(picker, button("Zapsat nákup")));
          s.expect(Locator.inside(picker, HtmlLocator.role("alert"))).toHaveText(packContents);
          s.type(Locator.inside(picker, textbox("Počet balení")), "0");
          s.click(Locator.inside(picker, button("Bez velikosti")));
          s.expect(Locator.inside(picker, HtmlLocator.role("alert"))).toHaveText(positivePacks);
          s.type(Locator.inside(picker, textbox("Počet balení")), "1,5");
          s.click(Locator.inside(picker, button("1 l")));
          s.expect(Locator.inside(picker, HtmlLocator.role("alert"))).toHaveText(positivePacks);
          s.type(Locator.inside(picker, textbox("Počet balení")), "3");
          s.click(Locator.inside(picker, button("Bez velikosti")));
          performed(s, { _tag: "Buy", item: "milk", unit: "balení", amount: 3, label: null });
        }),
      ),
    ).resolves.toBeUndefined());

  const cream = op({
    kind: "add",
    item: "cream",
    name: "Smetana na vaření",
    unit: "kelímek",
    amount: 1,
  });
  const creamPicker = dialog("Koupeno: Smetana na vaření");
  const inCream = (locator: ReturnType<typeof button>) => Locator.inside(creamPicker, locator);
  const tapCream = (s: Scene) => {
    s.click(HtmlLocator.role("checkbox", { name: "Koupit Smetana na vaření" }));
    s.expect(creamPicker).toExist();
  };
  const cupBuy = { _tag: "Buy", item: "cream", unit: "kelímek", amount: 1, label: null } as const;

  test("a cup row asks for its size in ml and records the cup's own unit", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([cream]));
          s.expectMount(RevealNext({ key: "cream/kelímek/1/0" }));
          tapCream(s);
          s.expect(inCream(textbox("Počet kelímků"))).toHaveValue("1");
          s.expect(inCream(combobox("Jednotka"))).toHaveValue("mililitr");
          s.type(inCream(textbox("Obsah kelímku")), "200");
          s.click(inCream(button("Zapsat nákup")));
          performed(s, { ...cupBuy, pack: { amount: 200, unit: "ml" } });
        }),
      ),
    ).resolves.toBeUndefined());

  test("a cup size can be skipped, but a cup cannot contain cups", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([cream]));
          s.expectMount(RevealNext({ key: "cream/kelímek/1/0" }));
          tapCream(s);
          const alert = inCream(HtmlLocator.role("alert"));
          s.type(inCream(textbox("Obsah kelímku")), "2").type(
            inCream(combobox("Jednotka")),
            "kelímek",
          );
          s.expectMount(RevealOption({ key: "pack-size-unit-options" }));
          s.click(inCream(button("Zapsat nákup")));
          s.expect(alert).toHaveText(cupContents);
          s.type(inCream(textbox("Počet kelímků")), "0");
          s.click(inCream(button("Bez velikosti")));
          s.expect(alert).toHaveText(positiveCups);
          s.type(inCream(textbox("Počet kelímků")), "1");
          s.click(inCream(button("Bez velikosti")));
          performed(s, cupBuy);
        }),
      ),
    ).resolves.toBeUndefined());

  test("cups offer only sizes bought in cups, keeping their unit for a new one", () =>
    expect(
      run(
        Effect.gen(function* () {
          const bought = (unit: string, pack: { readonly amount: number; readonly unit: string }) =>
            op({ kind: "buy", item: "cream", unit, amount: 1, purchase: unit, pack });
          const s = yield* open(
            ready([
              cream,
              bought("kelímek", { amount: 250, unit: "g" }),
              bought("balení", { amount: 1, unit: "l" }),
              op({ kind: "finish", everyone: false }),
              by({ membership: "me", trip: 1 })({
                kind: "add",
                item: "cream",
                name: "Smetana na vaření",
                unit: "kelímek",
                amount: 1,
              }),
            ]),
          );
          s.expectMount(RevealNext({ key: "cream/kelímek/1/0" }));
          tapCream(s);
          s.expect(inCream(combobox("Jednotka"))).toHaveValue("gram");
          s.expect(inCream(button("1 l"))).toBeAbsent();
          s.click(inCream(button("250 g")));
          performed(s, { ...cupBuy, pack: { amount: 250, unit: "g" } });
        }),
      ),
    ).resolves.toBeUndefined());

  test("the basket shows pack purchases as count × contents and undo still works", () =>
    expect(
      run(
        Effect.gen(function* () {
          const bought = by({ membership: "me", trip: 1 })({
            kind: "buy",
            item: "milk",
            unit: "balení",
            amount: 2,
            purchase: "p2",
            pack: { amount: 1, unit: "l" },
          });
          const s = yield* open(ready([...packs, bought]));
          s.expectMount(RevealNext({ key: "done" }));
          const basket = HtmlLocator.role("region", { name: "V košíku" });
          s.expect(basket).toHaveText(twoLitrePacks);
          s.click(Locator.inside(basket, button("Vrátit")));
          performed(s, { _tag: "Record", intent: { kind: "undo", purchase: "p2" } });
        }),
      ),
    ).resolves.toBeUndefined());
});

describe("purchases (L4–L9)", () => {
  const history: Operation[] = [
    ...yesterday([
      op({ kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 1 }),
      op({ kind: "buy", item: "milk", unit: "l", amount: 12, purchase: "old", label: "12-pack" }),
    ]),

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

  test("only foreground and journal changes advance an idle session", () =>
    expect(
      run(
        Effect.gen(function* () {
          const buy = op({ kind: "buy", item: "milk", unit: "l", amount: 1, purchase: "p" });
          const state = ready([milk, buy]);
          const s = yield* open(state);
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          const later = buy.at + 61 * 60_000;
          s.subscription(
            "client",
            Msg.ChangedClient({ state: { ...state, offline: true }, now: later }),
          );
          s.expect(button("Vrátit")).toExist();
          s.subscription("foreground", Msg.ReturnedToForeground({ now: later }));
          s.expect(button("Vrátit")).toBeAbsent();
          s.expect(Locator.text("2 l")).toExist();

          const edited = yield* open(state);
          edited.expectMount(RevealNext({ key: "milk/l/1/0" }));
          edited.subscription(
            "client",
            Msg.ChangedClient({ state: ready([milk, buy, { ...bread, at: later }]), now: later }),
          );
          edited.expectMount(RevealNext({ key: "bread//2/0" }));
          edited.expect(button("Vrátit")).toBeAbsent();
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

describe("cookbook", () => {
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
          s.click(button("Kuchařka")).click(button("Bramboráky")).click(button("Upravit"));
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
          s.click(button("Kuchařka")).click(button("Bramboráky")).click(button("Upravit"));
          const field = combobox("Surovina");
          s.type(field, "B").expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.type(field, "").keydown(field, "Escape");
          s.resolve(EditDelay, Msg.EditPaused()).expectNone();
          s.expect(Locator.text("Vyberte surovinu.")).toExist();
        }),
      ),
    ).resolves.toBeUndefined());

  test("autosave waits until leaving the ingredient field before creating a new item", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([recipe]));
          s.click(button("Kuchařka")).click(button("Bramboráky")).click(button("Upravit"));
          const field = combobox("Surovina");
          s.type(field, "Mrk");
          s.resolve(EditDelay, Msg.EditPaused()).expectNone();
          s.type(field, "Mrkev").type(textbox("Množství"), "1");
          s.resolve(EditDelay, Msg.EditPaused());
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "r1",
            base: recipe.id,
            name: null,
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
          s.click(button("Kuchařka")).click(button("Bramboráky")).click(button("Upravit"));
          s.type(textbox("Množství"), "-1")
            .type(textbox("Název jídla"), "Placky")
            .resolve(EditDelay, Msg.EditPaused());
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "r1",
            base: recipe.id,
            name: "Placky",
            ingredients: null,
          });
          s.expect(Locator.text("Množství musí být nezáporné číslo.")).toExist();
          s.type(textbox("Množství"), "1").resolve(EditDelay, Msg.EditPaused()).expectNone();
        }),
      ),
    ).resolves.toBeUndefined());

  test("leaving the cookbook flushes local edits without overwriting a remote rename", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([recipe]));
          s.click(button("Kuchařka")).click(button("Bramboráky")).click(button("Upravit"));
          const remote = op({ kind: "recipe", recipe: "r1", base: recipe.id, name: "Placky" });
          s.subscription("client", Msg.ChangedClient({ state: ready([recipe, remote]) }));
          s.type(textbox("Množství"), "2").click(button("Nákup"));
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "r1",
            base: remote.id,
            name: null,
            ingredients: [{ item: "potato", name: "Brambory", unit: "kg", amount: 2 }],
          });
          s.expectNone();
        }),
      ),
    ).resolves.toBeUndefined());

  test("creates the first recipe with a directly typed new household item (P0, P8)", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([]));
          s.click(button("Kuchařka"));
          s.expect(
            Locator.text("Domácnost zatím nemá žádné recepty. Vytvořte první jídlo."),
          ).toExist();
          s.click(button("+ Nový recept"));
          s.type(textbox("Název jídla"), "Bramboráky")
            .type(combobox("Surovina"), "Brambory")
            .type(textbox("Množství"), "1")
            .type(combobox("Jednotka"), "kg");
          s.expectMount(RevealOption({ key: "unit-0-options" }));
          s.expect(dialog("Nová surovina")).toBeAbsent();
          s.click(button("Uložit recept"));
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "",
            base: "",
            name: "Bramboráky",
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
      .click(button("Kuchařka"))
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
          s.expect(option("+ Nová surovina „ml“")).toBeAbsent();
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
            ingredients: [{ item: "milk", name: "Mléko", unit: "l", amount: 2 }],
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("ingredient lookup works from the keyboard and resolves typed names on save", () =>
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
          s.expectMount(RevealOption({ key: "milk" }));
          s.expect(option("Mléko")).toHaveAttribute("aria-selected", "true");
          s.keydown(ingredient, "Enter");
          s.expect(household).toBeAbsent();
          s.expect(ingredient).toHaveValue("Mléko");
          // Typing an existing name without picking resolves to that household item on save.
          s.type(ingredient, "chleb");
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.expect(option("Chléb")).toExist();
          s.click(button("Uložit recept"));
          performed(s, {
            _tag: "SaveRecipe",
            recipe: "",
            base: "",
            name: "Lívance",
            ingredients: [{ item: "bread", name: "Chléb", unit: "", amount: null }],
          });
        }),
      ),
    ).resolves.toBeUndefined());

  const withPhoto = op({
    kind: "recipe",
    recipe: "r1",
    base: "",
    name: "Bramboráky",
    photo: "old",
    ingredients: [{ item: "potato", name: "Brambory", unit: "kg", amount: 1 }],
  });

  test("recipe detail and editor show existing photos read-only with no upload, generation or regeneration controls", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([withPhoto]));
          s.click(button("Kuchařka")).click(button("+ Nový recept"));
          const creating = dialog("Nový recept");
          s.expect(creating).toHaveAttribute("closedby", false);
          s.expect(creating).toHaveAttribute("class", centeredDialogClass);
          s.expect(button("Přidat fotku jídla")).toBeAbsent();
          s.expect(button("Vygenerovat obrázek")).toBeAbsent();
          s.expect(button("Vyfotit")).toBeAbsent();
          s.expect(button("Nahrát obrázek")).toBeAbsent();
          s.expect(Locator.inside(creating, Locator.tag("img"))).toBeAbsent();
          s.click(button("Zrušit"));

          s.click(button("Bramboráky"));
          const detail = dialog("Bramboráky");
          s.expect(Locator.inside(detail, Locator.tag("img"))).toHaveAttribute(
            "src",
            "/api/photos/old",
          );
          s.expect(button("Přegenerovat ilustraci")).toBeAbsent();

          s.click(button("Upravit"));
          const editing = dialog("Upravit recept");
          s.expect(Locator.inside(editing, Locator.tag("img"))).toHaveAttribute(
            "src",
            "/api/photos/old",
          );
          s.expect(button("Změnit fotku jídla")).toBeAbsent();
          s.expect(button("Vygenerovat obrázek")).toBeAbsent();
          s.click(button("Zavřít"));
          s.expectNone();
        }),
      ),
    ).resolves.toBeUndefined());

  test("enrichment manifest supplies localized names and cached variant URLs across detail and editor, while renames show immediately", () =>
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
          s.click(button("Kuchařka"));
          s.expect(button("Domácí bramboráky")).toExist();
          s.expect(Locator.inside(Locator.tag("li"), Locator.tag("img"))).toHaveAttribute(
            "src",
            "blob:hero-1",
          );

          s.click(button("Domácí bramboráky"));
          s.expect(Locator.inside(dialog("Domácí bramboráky"), Locator.tag("img"))).toHaveAttribute(
            "src",
            "blob:hero-1",
          );
          s.click(button("Upravit"));
          s.expect(Locator.inside(dialog("Upravit recept"), Locator.tag("img"))).toHaveAttribute(
            "src",
            "blob:hero-1",
          );
          s.click(button("Zavřít"));
          s.click(button("Kuchařka"));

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

  test("local selections scale and group ingredients, adding only the shortage to existing rows", () =>
    expect(
      run(
        Effect.gen(function* () {
          const soup = op({
            kind: "recipe",
            recipe: "r2",
            base: "",
            name: "Polévka",
            ingredients: [
              { item: "potato", name: "Brambory", unit: "g", amount: 500 },
              { item: "salt", name: "Sůl", unit: "", amount: null },
            ],
          });
          const listed = op({
            kind: "add",
            item: "potato",
            name: "Brambory",
            unit: "kg",
            amount: 1,
          });
          const s = yield* open(ready([recipe, soup, listed]));
          s.expectMount(RevealNext({ key: "potato/kg/1/0" }));
          s.click(button("Kuchařka")).click(button("Vybrat Bramboráky"));
          s.expect(button("1×")).toHaveAttribute("aria-pressed", "true");
          s.click(button("2×")).click(button("Vybrat Polévka"));
          s.expectNone();
          s.click(button("Kontrola v kuchyni"));
          s.click(button("Brambory · 2,5 kg Na seznamu 1 kg"));
          s.type(HtmlLocator.role("slider", { name: "Máme doma" }), "0.5");
          s.click(button("Sůl")).click(button("Pokračovat (2)")).click(button("Přidat na seznam"));
          performedAll(s, [
            {
              _tag: "Record",
              intent: { kind: "add", item: "potato", name: "Brambory", unit: "kg", amount: 2 },
            },
            {
              _tag: "Record",
              intent: { kind: "add", item: "salt", name: "Sůl", unit: "", amount: null },
            },
          ]);
          s.expect(button("Kontrola v kuchyni")).toBeAbsent();
          s.expect(button("Vybrat Polévka")).toHaveAttribute("aria-pressed", "false");
        }),
      ),
    ).resolves.toBeUndefined());

  test("the kitchen check adds only selected shortages (P5, P7)", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([recipe]));
          s.click(button("Kuchařka")).click(button("Bramboráky")).click(button("Přidat na nákup"));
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
              kind: "add",
              item: "potato",
              name: "Brambory",
              unit: "kg",
              amount: 0.5,
            },
          });
        }),
      ),
    ).resolves.toBeUndefined());
});

describe("restock (R0–R3)", () => {
  test("searches history and immediately re-adds a past purchase", () =>
    expect(
      run(
        Effect.gen(function* () {
          const operations = [
            ...yesterday([
              op({ kind: "add", item: "y", name: "Jogurt", unit: "ks", amount: 2 }),
              op({ kind: "buy", item: "y", unit: "ks", amount: 2, purchase: "py" }),
            ]),
          ];
          const s = yield* open(ready(operations));
          s.click(button("Spíž"));
          s.expect(Locator.text("Zatím není potřeba nic doplnit.")).toExist();
          s.type(HtmlLocator.role("searchbox", { name: "Hledat v historii" }), "jog");
          s.click(button("Znovu přidat Jogurt"));
          performed(s, { _tag: "AddItem", item: "y", name: "Jogurt", unit: "ks", amount: 2 });
          s.expect(heading("Spíž")).toExist();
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
  const account = button("Účet a zařízení");
  const accountPanel = dialog("Účet a zařízení");
  const membersLink = button("Členové a pozvánky");
  const aiLink = button("AI ilustrace a překlady");
  const sessionsLink = button("Automatické nákupy");
  const cap = textbox("Měsíční limit domácnosti");
  const saveCap = button("Uložit limit");
  const retry = button("Zkusit znovu");
  const automatic = HtmlLocator.role("switch", { name: "Automatické generování" });
  const gemini = HtmlLocator.role("switch", { name: "Záložní poskytovatel Gemini" });
  const invite = button("Pozvat člena");
  const submitInvite = button("Povolit přístup");

  const settle = (s: Scene) => {
    s.resolve(Perform, Msg.LoadedMembers({ members }));
    s.resolve(Perform, Msg.LoadedAiSettings({ settings: aiSettings }));
  };

  const household = (state: ClientState) =>
    Effect.map(open(state), (s) => {
      s.click(button("Domácnost"));
      if (!state.offline) settle(s);
      return s;
    });

  test("the hub defaults to members, shows shared summaries and resets on section selection", () =>
    run(
      Effect.gen(function* () {
        const s = yield* household(ready([]));
        s.expect(HtmlLocator.role("complementary", { name: "Podrobnosti nákupu" })).toBeAbsent();
        expect(s.pending).toHaveLength(0);
        s.expect(membersLink).toHaveAttribute("aria-current", "page");
        s.expect(Locator.text("3 členové · 1 pozvánka")).toExist();
        s.expect(Locator.text("1 žádost")).toExist();
        s.expect(Locator.text("Petr čeká na schválení")).toExist();
        s.expect(Locator.text("Pauzy 60 / 20 / 40 min")).toExist();
        s.expect(Locator.text("Zapnuto · $1.25 / $10.00")).toExist();
        s.expect(button("Odhlásit se")).toBeAbsent();
        s.click(sessionsLink);
        s.expect(sessionsLink).toHaveAttribute("aria-current", "page");
        s.expect(invite).toBeAbsent();
        s.click(aiLink);
        s.expect(aiLink).toHaveAttribute("aria-current", "page");
        s.expect(automatic).toBeChecked();
        s.click(button("Zpět"));
        s.expect(membersLink).toHaveAttribute("aria-current", "page");
        s.click(aiLink).click(button("Domácnost"));
        settle(s);
        s.expect(membersLink).toHaveAttribute("aria-current", "page");
        s.expect(automatic).toBeAbsent();
      }),
    ));

  test("account and device dialog identifies me, switches language and dismisses", () =>
    run(
      Effect.gen(function* () {
        const s = yield* household(ready([]));
        s.expect(account).toHaveAttribute("aria-expanded", "false");
        s.click(account).expectMount(DismissBackdrop({}));
        s.expect(account).toHaveAttribute("aria-expanded", "true");
        s.expect(Locator.inside(accountPanel, Locator.text("Filip"))).toExist();
        s.expect(Locator.inside(accountPanel, Locator.text("filip@example.com"))).toExist();
        s.expect(
          HtmlLocator.role("link", { name: "Aplikace pro Android Stáhnout APK nebo PWA" }),
        ).toHaveAttribute("href", "/?install=android");
        s.expect(HtmlLocator.role("radio", { name: "Čeština" })).toBeChecked();
        s.change(HtmlLocator.role("radio", { name: "Українська" }), "uk");
        s.expectHas(ChooseLanguage);
        expect(s.pending.at(-1)?.command.args).toEqual({ language: "uk" });
        s.resolve(ChooseLanguage, undefined);
        s.click(Locator.inside(accountPanel, button("Zavřít")));
        s.expect(accountPanel).toBeAbsent();
      }),
    ));

  test("opening account from an active shopping session fetches only the signed-in identity directory", () =>
    run(
      Effect.gen(function* () {
        const s = yield* open(
          ready([milk, op({ kind: "buy", item: "milk", unit: "l", amount: 1, purchase: "mine" })]),
        );
        s.expectMount(RevealNext({ key: "milk/l/1/0" }));
        s.click(account).expectMount(DismissBackdrop({}));
        expect(s.pending.at(-1)?.command.args).toEqual({ action: { _tag: "LoadMembers" } });
        s.resolve(Perform, Msg.LoadedMembers({ members }));
        s.expect(Locator.inside(accountPanel, Locator.text("Filip"))).toExist();
        s.expectNone();
      }),
    ));

  test("sign-out consent opens from every main section", () =>
    run(
      Effect.gen(function* () {
        const s = yield* household(ready([]));
        for (const section of ["Domů", "Kuchařka", "Nákup", "Spíž", "Domácnost"]) {
          s.click(button(section));
          if (section === "Domácnost") settle(s);
          s.click(account).expectMount(DismissBackdrop({})).click(button("Odhlásit se"));
          s.expect(accountPanel).toBeAbsent();
          s.resolve(
            Perform,
            Msg.SignOutNeedsConfirm({ consent: { membership: "me", sessionEpoch: 1, pending: 1 } }),
          );
          const prompt = dialog("Odhlásit se?");
          s.expect(prompt).toHaveText(oneUnsent);
          s.click(Locator.inside(prompt, button("Zrušit")));
          s.expect(prompt).toBeAbsent();
          expect(s.pending).toHaveLength(0);
        }
      }),
    ));

  test("sign-out cancellation keeps the household open and changed counts require new consent", () =>
    run(
      Effect.gen(function* () {
        const s = yield* household(ready([]));
        const prompt = dialog("Odhlásit se?");
        const confirm = button("Potvrdit odhlášení");
        s.click(account).expectMount(DismissBackdrop({})).click(button("Odhlásit se"));
        s.resolve(
          Perform,
          Msg.SignOutNeedsConfirm({ consent: { membership: "me", sessionEpoch: 1, pending: 1 } }),
        );
        s.expect(prompt).toHaveText(oneUnsent);
        s.click(Locator.inside(prompt, button("Zrušit")));
        s.expect(prompt).toBeAbsent();
        expect(s.pending).toHaveLength(0);
        s.click(account).expectMount(DismissBackdrop({})).click(button("Odhlásit se"));
        s.resolve(
          Perform,
          Msg.SignOutNeedsConfirm({ consent: { membership: "me", sessionEpoch: 1, pending: 1 } }),
        );
        s.click(confirm);
        s.resolve(
          Perform,
          Msg.SignOutNeedsConfirm({ consent: { membership: "me", sessionEpoch: 1, pending: 2 } }),
        );
        s.expect(prompt).toHaveText(twoUnsent);
        s.click(confirm);
        performed(s, {
          _tag: "SignOut",
          consent: { membership: "me", sessionEpoch: 1, pending: 2 },
        });
        s.expect(prompt).toBeAbsent();
      }),
    ));

  test("losing connectivity disables sign-out confirmation", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* household(ready([]));
          s.click(account).expectMount(DismissBackdrop({})).click(button("Odhlásit se"));
          s.resolve(
            Perform,
            Msg.SignOutNeedsConfirm({ consent: { membership: "me", sessionEpoch: 1, pending: 3 } }),
          );
          s.subscription("client", Msg.ChangedClient({ state: { ...ready([]), offline: true } }));
          s.expect(dialog("Odhlásit se?")).toHaveText(needsConnection);
          s.expect(button("Potvrdit odhlášení")).toBeDisabled();
        }),
      ),
    ).resolves.toBeUndefined());

  test("household thresholds validate and save the latest shared settings", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* household(ready([]));
          s.click(sessionsLink);
          s.expect(button("Uložit časy")).toBeDisabled();
          const active = textbox("Když zbývají položky");
          const done = textbox("Když je vše koupeno");
          const gap = textbox("Pauza mezi trasami");
          s.expect(active).toHaveValue("60");
          s.expect(done).toHaveValue("20");
          s.expect(gap).toHaveValue("40");
          s.type(active, "0").click(button("Uložit časy"));
          s.expect(HtmlLocator.role("alert")).toHaveText(
            "Zadejte kladný počet minut do každého pole.",
          );
          s.expectNone();
          s.type(active, "45").type(done, "10,5");
          s.subscription(
            "client",
            Msg.ChangedClient({
              state: ready([
                op({
                  kind: "settings",
                  activeIdleMinutes: 55,
                  doneIdleMinutes: 20,
                  routeGapMinutes: 30,
                }),
              ]),
            }),
          );
          s.expect(gap).toHaveValue("30");
          s.click(button("Uložit časy"));
          performed(s, {
            _tag: "Record",
            intent: {
              kind: "settings",
              activeIdleMinutes: 45,
              doneIdleMinutes: 10.5,
              routeGapMinutes: 30,
            },
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("shows the invitation tree and decides requests (H1, H3)", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* household(ready([]));
          s.expect(Locator.text("Zakladatel")).toExist();
          s.expect(Locator.text("Čeká na přihlášení")).toExist();
          s.expect(button("Zamítnout Petr")).toExist();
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
          s.click(invite);
          s.expect(dialog("Pozvat člena")).toHaveAttribute("class", centeredDialogClass);
          const email = textbox("E-mail účtu Google");
          s.type(email, "not-an-email").click(submitInvite);
          s.expect(HtmlLocator.role("alert")).toHaveText(
            "Zadejte platnou e-mailovou adresu Google.",
          );
          s.type(email, "Olena@Example.com").click(submitInvite);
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
          s.type(email, "nova@example.com").click(submitInvite);
          s.expect(submitInvite).toBeDisabled();
          performed(s, { _tag: "Invite", email: "nova@example.com" });
          s.expect(dialog("Pozvat člena")).toBeAbsent();
          s.resolve(Perform, Msg.LoadedMembers({ members }));
          s.click(invite);
          s.expect(email).toHaveValue("");
          s.click(Locator.inside(dialog("Pozvat člena"), button("Zrušit")));
          s.expect(email).toBeAbsent();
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

  test("offline members and AI recover after sync while time settings work locally", () =>
    run(
      Effect.gen(function* () {
        const s = yield* household({ ...ready([]), offline: true });
        expect(s.pending).toHaveLength(0);
        s.expect(Locator.text("Vyžaduje připojení")).toHaveCount(2);
        s.click(membersLink);
        s.expect(invite).toBeDisabled();
        s.expect(heading("Bez připojení")).toExist();
        s.click(retry);
        performed(s, { _tag: "Sync" });
        s.click(account).expectMount(DismissBackdrop({}));
        s.expect(Locator.text("Účet Google")).toExist();
        s.expect(button("Odhlásit se")).toBeDisabled();
        s.click(Locator.inside(accountPanel, button("Zavřít")));
        s.click(sessionsLink);
        s.type(textbox("Pauza mezi trasami"), "35").click(button("Uložit časy"));
        s.resolve(Perform, Msg.SucceededAction({ action: "Record", thresholds: true }));
        s.expect(Locator.text("Časy uloženy")).toExist();
        s.click(aiLink);
        s.expect(heading("Bez připojení")).toExist();
        s.expect(automatic).toBeAbsent();
        s.click(retry);
        performed(s, { _tag: "Sync" });
        s.subscription("client", Msg.ChangedClient({ state: ready([]) }));
        s.expect(Locator.text("Načítám nastavení AI…")).toExist();
        settle(s);
        s.expect(automatic).toBeChecked();
      }),
    ));

  test("members and AI failures can be retried independently", () =>
    run(
      Effect.gen(function* () {
        const s = yield* open(ready([]));
        s.click(button("Domácnost"));
        s.expect(Locator.text("Načítám členy…")).toExist();
        for (const action of ["LoadMembers", "LoadAiSettings"])
          s.resolve(Perform, Msg.FailedAction({ action, reason: "rejected", detail: "failed" }));
        s.click(membersLink).click(retry);
        expect(s.pending.at(-1)?.command.args).toEqual({ action: { _tag: "LoadMembers" } });
        s.resolve(Perform, Msg.LoadedMembers({ members }));
        s.expect(invite).toBeDisabled(false);
        s.click(aiLink).click(retry);
        expect(s.pending.at(-1)?.command.args).toEqual({ action: { _tag: "LoadAiSettings" } });
        s.resolve(
          Perform,
          Msg.LoadedAiSettings({
            settings: {
              ...aiSettings,
              settings: { ...aiSettings.settings, monthlyCapMicrousd: 0 },
            },
          }),
        );
        s.expect(Locator.text("Limit byl dosažen. Generování je pozastaveno.")).toExist();
        s.expect(automatic).toBeChecked();
      }),
    ));

  test("AI switches persist immediately without losing an edited cap, which saves separately", () =>
    run(
      Effect.gen(function* () {
        const s = yield* household(ready([]));
        s.click(aiLink);
        s.expect(heading("Útrata za 2026-12")).toExist();
        s.expect(Locator.text("Čeština · cs")).toExist();
        s.expect(Locator.text("Українська · uk")).toExist();
        s.expect(saveCap).toBeDisabled();
        s.type(cap, "-5");
        s.expect(saveCap).toBeDisabled();
        s.type(cap, "7,50").click(automatic);
        s.expect(gemini).toBeDisabled();
        expect(s.pending.at(-1)?.command.args).toEqual({
          action: { _tag: "UpdateAiSettings", enabled: false },
        });
        const disabled = { ...aiSettings.settings, enabled: false };
        s.resolve(
          Perform,
          Msg.LoadedAiSettings({
            settings: { ...aiSettings, settings: disabled },
            saved: "switch",
          }),
        );
        s.expect(automatic).toBeChecked(false);
        s.expect(cap).toHaveValue("7,50");
        s.click(gemini);
        expect(s.pending.at(-1)?.command.args).toEqual({
          action: { _tag: "UpdateAiSettings", geminiFallback: false },
        });
        s.resolve(
          Perform,
          Msg.FailedAction({ action: "UpdateAiSettings", reason: "offline", detail: "failed" }),
        );
        s.expect(gemini).toBeChecked();
        s.expect(HtmlLocator.role("alert")).toExist();
        s.click(button("Zavřít")).click(gemini);
        const noFallback = { ...disabled, geminiFallback: false };
        s.resolve(
          Perform,
          Msg.LoadedAiSettings({
            settings: { ...aiSettings, settings: noFallback },
            saved: "switch",
          }),
        );
        s.expect(gemini).toBeChecked(false);
        s.click(saveCap);
        expect(s.pending.at(-1)?.command.args).toEqual({
          action: { _tag: "UpdateAiSettings", monthlyCapMicrousd: 7_500_000 },
        });
        s.resolve(
          Perform,
          Msg.LoadedAiSettings({
            settings: { ...aiSettings, settings: { ...noFallback, monthlyCapMicrousd: 7_500_000 } },
            saved: "cap",
          }),
        );
        s.expect(Locator.text("Pozastaveno · $1.25 / $7.50")).toExist();
        s.expect(Locator.text("Nastavení uloženo")).toExist();
        s.expect(cap).toHaveValue("7.50");
        s.expect(saveCap).toBeDisabled();
      }),
    ));
});
