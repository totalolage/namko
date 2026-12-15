import { afterAll, expect, test } from "bun:test";
import { Component } from "@effect/ui";
import { BrowserHost } from "@effect/ui/html";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { Window } from "happy-dom";
import { Perform } from "../src/app/perform";
import { Household, HouseholdError, type Intent } from "../src/household";
import { ChooseLanguage } from "../src/ui/language";
import { load } from "./etsx";
import { op, ready } from "./fixtures";

// The real DOM host, so the browser path (mount, native inputs, events) is covered too.
const window = new Window({ url: "https://namko.test/" });
const globals = [
  "document",
  "Node",
  "Element",
  "HTMLElement",
  "Event",
  "MouseEvent",
  "HTMLInputElement",
  "MutationObserver",
];
for (const name of globals) {
  Object.defineProperty(globalThis, name, { value: Reflect.get(window, name), configurable: true });
}
afterAll(async () => {
  for (const name of globals) Reflect.deleteProperty(globalThis, name);
  await window.happyDOM.close();
});

const { components } = await load();

const sent: Intent[] = [];
const milk = op({ kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 3 });
const household = Layer.succeed(
  Household,
  Household.of({
    states: Stream.make(ready([milk])),
    send: (intent) =>
      Effect.sync(() => {
        sent.push(intent);
      }),
    sync: Effect.void,
    photo: () => Effect.fail(HouseholdError.make({ reason: "offline", detail: "offline" })),
    signIn: Effect.void,
    signOut: Effect.void,
    members: Effect.fail(HouseholdError.make({ reason: "offline", detail: "offline" })),
    invite: () => Effect.void,
    decide: () => Effect.void,
    remove: () => Effect.void,
  }),
);

const App = components.App.pipe(
  Component.provide(
    Layer.merge(Perform.layer.pipe(Layer.provideMerge(household)), ChooseLanguage.layer),
  ),
);

test("a native checkbox records the purchase and leaves the tick to the store", async () => {
  const body = document.body;
  const tick = () => {
    const box = body.querySelector('input[type="checkbox"][aria-label="Koupit Mléko"]');
    return box instanceof HTMLInputElement ? box : undefined;
  };
  await BrowserHost.mount(App, {}, body).pipe(
    Layer.build,
    Effect.andThen(Effect.sleep("20 millis")),
    Effect.andThen(
      Effect.sync(() => {
        expect(body.querySelector("h1")?.textContent).toBe("Nákup");
        tick()?.click();
        // The model, not the browser's own toggle, decides the tick.
        expect(tick()?.checked).toBe(false);
      }),
    ),
    Effect.andThen(Effect.sleep("20 millis")),
    Effect.scoped,
    Effect.runPromise,
  );
  expect(sent).toMatchObject([{ kind: "buy", item: "milk", unit: "l", amount: 3 }]);
});
