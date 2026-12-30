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
          s.expect(heading("Kuchařka")).toExist();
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
            op({ kind: "buy", item: "milk", unit: "l", amount: 1, purchase: "p" }),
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

  test("shows shopping and inline pantry actions", () =>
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
            stamped(
              trip1({ kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 2 }),
              now - 6 * DAY,
            ),
            stamped(
              trip1({ kind: "buy", item: "milk", unit: "l", amount: 2, purchase: "p2" }),
              now - 6 * DAY + 10,
            ),
            stamped(
              trip1({ kind: "add", item: "butter", name: "Máslo", unit: "g", amount: 250 }),
              now - 6 * DAY + 15,
            ),
          ];

          const s = yield* open(ready(ops));
          settleLoadMembers(s);
          s.expect(heading("Jdeme nakoupit")).toExist();
          s.expect(heading("Dochází")).toExist();
          s.expect(button("Spíž ›")).toExist();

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

  test("opens a shared list directly alongside access requests", () =>
    expect(
      run(
        Effect.gen(function* () {
          const ops = [
            op({ kind: "add", item: "bread", name: "Chléb", unit: "ks", amount: 1 }),
            by({ membership: "olena", trip: 0 })({
              kind: "buy",
              item: "bread",
              unit: "ks",
              amount: 0.5,
              purchase: "b",
            }),
          ];
          const s = yield* open(ready(ops));
          settleLoadMembers(s, {
            me: "me",
            members: [],
            requests: [{ id: "req-1", email: "marta@example.com", name: "Marta" }],
            invitations: [],
          });
          s.expect(heading("Žádost o přístup")).toExist();
          s.expect(heading("Jdeme nakoupit")).toExist();
          s.click(button("Otevřít nákup"));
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
          s.click(button("Zobrazit žádost"));
          s.expect(heading("Členové a pozvánky")).toExist();
          s.expect(button("Zpět")).toExist();
          settleLoadMembers(s, {
            me: "me",
            members: [],
            requests: [{ id: "req-2", email: "petr@example.com", name: "Petr" }],
            invitations: [],
          });
          expectPerformed(s, { _tag: "LoadAiSettings" });
          s.expect(button("Schválit Petr")).toExist();
        }),
      ),
    ).resolves.toBeUndefined());

  test("a cookbook alone shows the caught-up state", () =>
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
          ];
          const s = yield* open(ready(ops));
          settleLoadMembers(s);
          s.expect(heading("Vše je připraveno")).toExist();
        }),
      ),
    ).resolves.toBeUndefined());

  test("onboarding survives member load failure and conflicts open the list", () =>
    expect(
      run(
        Effect.gen(function* () {
          const onboarding = yield* open(ready([]));
          // Silent ignore when LoadMembers fails on Home
          onboarding.expectHas(Perform);
          onboarding.resolve(
            Perform,
            Msg.FailedAction({ action: "LoadMembers", reason: "offline", detail: "offline" }),
          );
          onboarding.click(button("+ Nový recept"));
          onboarding.expect(heading("Nový recept")).toExist();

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
          conflicted.click(button("Vyřešit"));
          conflicted.mounted(RevealNext);
          conflicted.expect(Locator.text("Koupili jste totéž?")).toExist();
        }),
      ),
    ).resolves.toBeUndefined());
});
