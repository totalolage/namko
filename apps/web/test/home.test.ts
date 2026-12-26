import { describe, expect, test } from "bun:test";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type { Operation } from "../../../packages/core/src/operations";
import { Action } from "../src/app/messages";
import type { ClientState, Members } from "../src/household";
import { load } from "./etsx";
import { by, op, ready } from "./fixtures";

const { components } = await load();
const { Msg } = await import("../src/app/messages");
const { Perform } = await import("../src/app/perform");
const { RevealNext } = await import("../src/ui/reveal.etsx");

const sameAction = Schema.toEquivalence(Action);
const sentAction = Schema.decodeUnknownOption(Schema.Struct({ action: Action }));
const run = (effect: Effect.Effect<void, never, Scope.Scope>) =>
  effect.pipe(Effect.scoped, Effect.runPromise);
const button = (name: string) => HtmlLocator.role("button", { name });
const heading = (name: string) => HtmlLocator.role("heading", { name });

const open = (state: ClientState) =>
  Effect.map(HtmlScene.make(components.App, {}), (s) =>
    s.subscription("client", Msg.ChangedClient({ state })),
  );

const settleLoadMembers = (
  s: Effect.Success<ReturnType<typeof open>>,
  members: Members = { me: "me", members: [], requests: [], invitations: [] },
) => {
  s.resolve(Perform, Msg.LoadedMembers({ members }));
};

const expectPerformed = (s: Effect.Success<ReturnType<typeof open>>, action: Action) => {
  s.expectHas(Perform);
  const sent = Option.getOrUndefined(sentAction(s.pending.at(-1)?.command.args));
  if (sent === undefined || !sameAction(sent.action, action)) {
    throw new Error(`Expected ${action._tag}, got ${sent?.action._tag ?? "nothing"}`);
  }
  s.resolve(Perform, Msg.SucceededAction({ action: action._tag }));
};

const DAY = 86_400_000;
const stamped = (operation: Operation, at: number): Operation => ({ ...operation, at });

describe("web home dashboard", () => {
  test("a fast finish stays quiet and only a deferred finish fills the reserved header slot", () =>
    expect(
      run(
        Effect.gen(function* () {
          const state = {
            ...ready([op({ kind: "join" }), op({ kind: "finish", everyone: false })]),
            pending: 1,
          };
          const s = yield* open(state);
          settleLoadMembers(s);
          const slot = Locator.inside(Locator.tag("header"), Locator.tag("div"));
          const notice = Locator.text("Minulý nákup čeká na spojení");
          s.expect(slot).toHaveAttribute("aria-hidden", "true");
          s.expect(notice).toBeAbsent();
          s.subscription(
            "client",
            Msg.ChangedClient({ state: { ...state, offline: true, deferred: 1 } }),
          );
          s.expect(notice).toBeAbsent();
          s.subscription(
            "client",
            Msg.ChangedClient({ state: { ...state, deferred: 1, deferredClosure: true } }),
          );
          s.expect(slot).toHaveText("Minulý nákup čeká na spojení");
          s.expect(Locator.inside(Locator.tag("main"), notice)).toBeAbsent();
        }),
      ),
    ).resolves.toBeUndefined());

  test("empty household lands on Home onboarding and hides right-hand Context aside", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([]));
          settleLoadMembers(s);
          s.expect(heading("Domů")).toExist();
          s.expect(heading("Přidat první recept")).toExist();
          s.expect(button("+ Nový recept")).toExist();
          s.expect(HtmlLocator.role("complementary", { name: "Podrobnosti nákupu" })).toHaveCount(
            0,
          );
          s.click(button("+ Nový recept"));
          s.expect(heading("Plán jídel")).toExist();
          s.expect(HtmlLocator.role("dialog", { name: "Nový recept" })).toExist();
        }),
      ),
    ).resolves.toBeUndefined());

  test("smart launch opens Shopping List when this member is actively shopping", () =>
    expect(
      run(
        Effect.gen(function* () {
          const ops = [
            op({ kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 2 }),
            op({ kind: "join" }),
          ];
          const s = yield* open(ready(ops));
          s.mounted(RevealNext);
          s.expect(heading("Nákup")).toExist();
          s.click(button("Domů"));
          settleLoadMembers(s);
          s.expect(heading("Domů")).toExist();
        }),
      ),
    ).resolves.toBeUndefined());

  test("shows Shopping #1, Cooking with named missing ingredient, and Pantry inline actions", () =>
    expect(
      run(
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const trip0 = by({ membership: "me", trip: 0 });
          const trip1 = by({ membership: "me", trip: 1 });
          const ops: Operation[] = [
            stamped(
              trip0({ kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 2 }),
              now - 10 * DAY,
            ),
            stamped(
              trip0({ kind: "buy", item: "milk", unit: "l", amount: 2, purchase: "p1" }),
              now - 10 * DAY + 10,
            ),
            stamped(trip0({ kind: "finish", everyone: true }), now - 10 * DAY + 20),
            stamped(
              trip1({ kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 2 }),
              now - 6 * DAY,
            ),
            stamped(
              trip1({ kind: "buy", item: "milk", unit: "l", amount: 2, purchase: "p2" }),
              now - 6 * DAY + 10,
            ),
            stamped(
              trip1({
                kind: "recipe",
                recipe: "r1",
                base: "",
                name: "Boršč",
                ingredients: [{ item: "beet", name: "Řepa", unit: "g", amount: 500 }],
              }),
              now - 6 * DAY + 11,
            ),
            stamped(
              trip1({
                kind: "recipe",
                recipe: "r2",
                base: "",
                name: "Mléčná rýže",
                ingredients: [{ item: "butter", name: "Máslo", unit: "g", amount: 250 }],
              }),
              now - 6 * DAY + 12,
            ),
            stamped(
              trip1({ kind: "plan", recipe: "r1", batch: "b1", multiplier: 1 }),
              now - 6 * DAY + 13,
            ),
            stamped(
              trip1({ kind: "plan", recipe: "r2", batch: "b2", multiplier: 0.5 }),
              now - 6 * DAY + 14,
            ),
            stamped(
              trip1({ kind: "add", item: "butter", name: "Máslo", unit: "g", amount: 250 }),
              now - 6 * DAY + 15,
            ),
            stamped(trip1({ kind: "finish", everyone: true }), now - 6 * DAY + 20),
          ];

          const s = yield* open(ready(ops));
          settleLoadMembers(s);
          s.expect(heading("Jdeme nakoupit")).toExist();
          s.expect(heading("Vaříme")).toExist();
          s.expect(heading("Dochází")).toExist();
          s.expect(Locator.text("Chybí Máslo")).toExist();

          s.click(button("Uvařeno"));
          expectPerformed(s, { _tag: "Record", intent: { kind: "cook", batch: "b1" } });

          s.click(button("+ Přidat"));
          expectPerformed(s, {
            _tag: "AddItem",
            item: "milk",
            name: "Mléko",
            unit: "l",
            amount: 2,
          });

          s.click(button("Tentokrát ne"));
          expectPerformed(s, {
            _tag: "Record",
            intent: { kind: "skip", item: "milk", forever: false },
          });
        }),
      ),
    ).resolves.toBeUndefined());

  test("surfaces online pending requests and Join shop actions", () =>
    expect(
      run(
        Effect.gen(function* () {
          const ops = [
            op({ kind: "add", item: "bread", name: "Chléb", unit: "ks", amount: 1 }),
            by({ membership: "olena", trip: 0 })({ kind: "join" }),
          ];
          const s = yield* open(ready(ops));
          settleLoadMembers(s, {
            me: "me",
            members: [],
            requests: [{ id: "req-1", email: "marta@example.com", name: "Marta" }],
            invitations: [],
          });
          s.expect(heading("Žádost o přístup")).toExist();
          s.expect(heading("Někdo už nakupuje")).toExist();

          s.click(button("Přidat se k nákupu"));
          expectPerformed(s, { _tag: "Record", intent: { kind: "join" } });
          s.mounted(RevealNext);
          s.expect(heading("Nákup")).toExist();
        }),
      ),
    ).resolves.toBeUndefined());

  test("loads pending requests when a remembered session transitions offline to online on Home", () =>
    expect(
      run(
        Effect.gen(function* () {
          const ops = [op({ kind: "add", item: "bread", name: "Chléb", unit: "ks", amount: 1 })];
          // Remembered sessions emit ready+offline first, then ready+online.
          const s = yield* open({ ...ready(ops), offline: true });
          s.expectNone();
          s.expect(heading("Jdeme nakoupit")).toExist();

          s.subscription("client", Msg.ChangedClient({ state: { ...ready(ops), offline: false } }));
          settleLoadMembers(s, {
            me: "me",
            members: [],
            requests: [{ id: "req-2", email: "petr@example.com", name: "Petr" }],
            invitations: [],
          });
          s.expect(heading("Žádost o přístup")).toExist();
          s.expect(Locator.text("Petr · 1 čeká")).toExist();

          // Subsequent online updates while members are already loaded do not re-fetch.
          s.subscription("client", Msg.ChangedClient({ state: { ...ready(ops), offline: false } }));
          s.expectNone();
        }),
      ),
    ).resolves.toBeUndefined());

  test("shows caught-up state when meals are planned and checked with nothing left to buy", () =>
    expect(
      run(
        Effect.gen(function* () {
          const ops = [
            op({
              kind: "recipe",
              recipe: "r1",
              base: "",
              name: "Boršč",
              ingredients: [{ item: "milk", name: "Mléko", unit: "l", amount: 1 }],
            }),
            op({ kind: "plan", recipe: "r1", batch: "b1", multiplier: 1 }),
            op({
              kind: "check",
              item: "milk",
              name: "Mléko",
              unit: "l",
              amount: 0,
              share: 0,
              expected: 1,
            }),
          ];
          const s = yield* open(ready(ops));
          settleLoadMembers(s);
          s.expect(heading("Vše je připraveno")).toExist();
        }),
      ),
    ).resolves.toBeUndefined());

  test("covers kitchen check, finish, conflicts, review, plan, pending closure, and Home actions", () =>
    expect(
      run(
        Effect.gen(function* () {
          // 1. Onboarding starts a new recipe editor directly
          const onboarding = yield* open(ready([]));
          // Silent ignore when LoadMembers fails on Home
          onboarding.expectHas(Perform);
          onboarding.resolve(
            Perform,
            Msg.FailedAction({ action: "LoadMembers", reason: "offline", detail: "offline" }),
          );
          onboarding.click(button("+ Nový recept"));
          onboarding.expect(heading("Nový recept")).toExist();

          // 2. Plan-meals CTA when household has recipes/history but nothing planned or cooking
          const recipeOnly = yield* open(
            ready([
              op({
                kind: "recipe",
                recipe: "r1",
                base: "",
                name: "Boršč",
                ingredients: [
                  { item: "butter", name: "Máslo", unit: "g", amount: 50 },
                  { item: "cream", name: "Smetana", unit: "ml", amount: 100 },
                ],
              }),
            ]),
          );
          settleLoadMembers(recipeOnly);
          recipeOnly.expect(heading("Naplánovat jídla")).toExist();

          // 3. Kitchen check action opens kitchen check modal on Plan
          const planned = yield* open(
            ready([
              op({
                kind: "recipe",
                recipe: "r1",
                base: "",
                name: "Boršč",
                ingredients: [{ item: "butter", name: "Máslo", unit: "g", amount: 50 }],
              }),
              op({ kind: "plan", recipe: "r1", batch: "b1", multiplier: 1 }),
            ]),
          );
          settleLoadMembers(planned);
          planned.expect(heading("Zkontrolovat kuchyni")).toExist();
          planned.click(button("Zkontrolovat"));
          planned.expect(HtmlLocator.role("dialog", { name: "Co doma chybí?" })).toExist();

          // 4. Plan changed -> review hero + pending closure status
          const changed = yield* open({
            ...ready([
              op({
                kind: "recipe",
                recipe: "r1",
                base: "",
                name: "Boršč",
                ingredients: [{ item: "butter", name: "Máslo", unit: "g", amount: 50 }],
              }),
              op({ kind: "plan", recipe: "r1", batch: "b1", multiplier: 1 }),
              op({
                kind: "check",
                item: "butter",
                name: "Máslo",
                unit: "g",
                amount: 50,
                share: 50,
                expected: 50,
              }),
              op({ kind: "plan", recipe: "r1", batch: "b1", multiplier: 2 }),
              op({ kind: "finish", everyone: false }),
            ]),
            pending: 1,
            deferred: 1,
            deferredClosure: true,
          });
          settleLoadMembers(changed);
          changed.expect(heading("Změněné suroviny")).toExist();
          changed.expect(Locator.text("Minulý nákup čeká na spojení")).toExist();

          // 5. Conflicts + everything bought -> finish action opens finish dialog
          const conflicted = yield* open(
            ready([
              op({ kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 1 }),
              by({ membership: "olena", trip: 0 })({
                kind: "buy",
                item: "milk",
                unit: "l",
                amount: 1,
                purchase: "p1",
              }),
              by({ membership: "petr", trip: 0 })({
                kind: "buy",
                item: "milk",
                unit: "l",
                amount: 1,
                purchase: "p2",
              }),
            ]),
          );
          settleLoadMembers(conflicted);
          conflicted.expect(heading("K rozhodnutí")).toExist();
          conflicted.expect(heading("Vše v košíku")).toExist();
          conflicted.click(button("Dokončit nákup"));
          conflicted.mounted(RevealNext);
          conflicted.expect(HtmlLocator.role("dialog", { name: "Dokončit nákup" })).toExist();

          // 6. Multiple missing ingredients & clicking Detail opens Cooking batch
          const multiMissing = yield* open(
            ready([
              op({ kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 1 }),
              op({ kind: "buy", item: "milk", unit: "l", amount: 1, purchase: "pm" }),
              op({
                kind: "recipe",
                recipe: "r1",
                base: "",
                name: "Boršč",
                ingredients: [
                  { item: "butter", name: "Máslo", unit: "g", amount: 50 },
                  { item: "cream", name: "Smetana", unit: "ml", amount: 100 },
                ],
              }),
              op({ kind: "plan", recipe: "r1", batch: "b1", multiplier: 1 }),
              op({ kind: "add", item: "butter", name: "Máslo", unit: "g", amount: 50 }),
              op({ kind: "add", item: "cream", name: "Smetana", unit: "ml", amount: 100 }),
              op({ kind: "finish", everyone: true }),
            ]),
          );
          settleLoadMembers(multiMissing);
          multiMissing.expect(Locator.text("Chybí 2 suroviny")).toExist();
          multiMissing.click(button("Detail ›"));
          multiMissing.expect(heading("Co vaříme")).toExist();
          multiMissing.expect(HtmlLocator.role("dialog", { name: "Boršč 1×" })).toExist();
        }),
      ),
    ).resolves.toBeUndefined());
});
