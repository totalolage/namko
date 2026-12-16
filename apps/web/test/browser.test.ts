import { afterAll, expect, test } from "bun:test";
import { Component } from "@effect/ui";
import { BrowserHost } from "@effect/ui/html";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import { Window } from "happy-dom";
import { Perform } from "../src/app/perform";
import { PhotoWork } from "../src/app/photo";
import { GenerationError, Household, HouseholdError, type Intent } from "../src/household";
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
  "FocusEvent",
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
    generatePhoto: () =>
      Effect.fail(GenerationError.make({ reason: "offline", detail: "offline" })),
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
    Layer.merge(
      Perform.layer.pipe(Layer.merge(PhotoWork.layer), Layer.provideMerge(household)),
      ChooseLanguage.layer,
    ),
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

test("the ingredient lookup stays open for a tapped option and closes when focus leaves", async () => {
  const body = document.body;
  body.replaceChildren();
  const find = (selector: string) => {
    const found = body.querySelector(selector);
    return found instanceof HTMLElement ? found : undefined;
  };
  const press = (name: string) =>
    Arr.findFirst(
      Array.from(body.querySelectorAll("button")),
      (button) => Str.trim(button.textContent ?? "") === name,
    )
      .pipe(Option.getOrUndefined)
      ?.click();
  const field = () => {
    const input = find('input[role="combobox"]');
    return input instanceof HTMLInputElement ? input : undefined;
  };
  const settle = Effect.sleep("20 millis");
  await BrowserHost.mount(App, {}, body).pipe(
    Layer.build,
    Effect.andThen(settle),
    Effect.andThen(Effect.sync(() => press("Plán"))),
    Effect.andThen(settle),
    Effect.andThen(Effect.sync(() => press("+ Nový recept"))),
    Effect.andThen(settle),
    Effect.andThen(Effect.sync(() => field()?.focus())),
    Effect.andThen(settle),
    Effect.andThen(
      Effect.sync(() => {
        expect(field()?.getAttribute("aria-expanded")).toBe("true");
        // A tap focuses the option before its click, which must not close the list.
        find('[role="option"]')?.focus();
      }),
    ),
    Effect.andThen(settle),
    Effect.andThen(Effect.sync(() => find('[role="option"]')?.click())),
    Effect.andThen(settle),
    Effect.andThen(
      Effect.sync(() => {
        expect(field()?.value).toBe("Mléko");
        expect(find('[role="listbox"]')).toBeUndefined();
        field()?.focus();
      }),
    ),
    Effect.andThen(settle),
    Effect.andThen(
      Effect.sync(() => {
        expect(find('[role="listbox"]')).toBeDefined();
        find('input[inputmode="decimal"]')?.focus();
      }),
    ),
    Effect.andThen(settle),
    Effect.andThen(Effect.sync(() => expect(find('[role="listbox"]')).toBeUndefined())),
    Effect.scoped,
    Effect.runPromise,
  );
});

test("photo options open in a bottom drawer without changing centered dialogs", async () => {
  const body = document.body;
  body.replaceChildren();
  const dialogOf = (label: string) => {
    const found = body.querySelector(`dialog[aria-label="${label}"]`);
    return found instanceof HTMLElement ? found : undefined;
  };
  const press = (name: string) =>
    Arr.findFirst(
      Array.from(body.querySelectorAll("button")),
      (button) =>
        Str.trim(button.textContent ?? "") === name || button.getAttribute("aria-label") === name,
    )
      .pipe(Option.getOrUndefined)
      ?.click();
  const settle = Effect.sleep("20 millis");
  await BrowserHost.mount(App, {}, body).pipe(
    Layer.build,
    Effect.andThen(settle),
    Effect.andThen(Effect.sync(() => press("Plán"))),
    Effect.andThen(settle),
    Effect.andThen(Effect.sync(() => press("+ Nový recept"))),
    Effect.andThen(settle),
    Effect.andThen(
      Effect.sync(() => {
        const editor = dialogOf("Nový recept");
        expect(editor?.hasAttribute("open")).toBe(true);
        expect(editor?.getAttribute("closedby")).toBeNull();
        expect(editor?.className).toContain("m-auto");
        press("Přidat fotku jídla");
      }),
    ),
    Effect.andThen(settle),
    Effect.andThen(
      Effect.sync(() => {
        const drawer = dialogOf("Fotka jídla");
        expect(drawer?.hasAttribute("open")).toBe(true);
        expect(drawer?.getAttribute("closedby")).toBe("any");
        expect(drawer?.className).toContain("bottom-0");
        expect(drawer?.className).toContain("top-auto");
        expect(drawer?.className).toContain("rounded-t-3xl");
        expect(drawer?.querySelector('[aria-hidden="true"]')).not.toBeNull();
        press("Vygenerovat obrázek");
      }),
    ),
    Effect.andThen(settle),
    Effect.andThen(
      Effect.sync(() => {
        const drawer = dialogOf("Fotka jídla");
        expect(drawer?.textContent).toContain("Nejdřív pojmenujte jídlo.");
        drawer?.dispatchEvent(new Event("cancel", { cancelable: true }));
      }),
    ),
    Effect.andThen(settle),
    Effect.andThen(
      Effect.sync(() => {
        expect(dialogOf("Fotka jídla")?.hasAttribute("open")).toBe(false);
        expect(dialogOf("Nový recept")?.hasAttribute("open")).toBe(true);
        press("Přidat fotku jídla");
      }),
    ),
    Effect.andThen(settle),
    Effect.andThen(
      Effect.sync(() => {
        const drawer = dialogOf("Fotka jídla");
        expect(drawer?.hasAttribute("open")).toBe(true);
        drawer?.dispatchEvent(new Event("close"));
      }),
    ),
    Effect.andThen(settle),
    Effect.andThen(
      Effect.sync(() => {
        expect(dialogOf("Fotka jídla")?.hasAttribute("open")).toBe(false);
        expect(dialogOf("Nový recept")?.hasAttribute("open")).toBe(true);
      }),
    ),
    Effect.scoped,
    Effect.runPromise,
  );
});
