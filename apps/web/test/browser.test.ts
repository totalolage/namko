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
import { emptyEnrichmentManifest } from "../../../packages/core/src/enrichment";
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
const boughtMilk = op({ kind: "buy", item: "milk", unit: "l", amount: 3, purchase: "pm" });
const appFor = (operations: ReadonlyArray<typeof milk>) => {
  const layer = Layer.succeed(
    Household,
    Household.of({
      states: Stream.make(ready(operations)),
      enrichments: Stream.make({ manifest: emptyEnrichmentManifest, blobs: {} }),
      send: (intent) =>
        Effect.sync(() => {
          sent.push(intent);
        }),
      sync: Effect.void,
      photo: () => Effect.fail(HouseholdError.make({ reason: "offline", detail: "offline" })),
      generatePhoto: () =>
        Effect.fail(GenerationError.make({ reason: "offline", detail: "offline" })),
      enrichmentSettings: Effect.fail(
        HouseholdError.make({ reason: "offline", detail: "offline" }),
      ),
      updateEnrichmentSettings: () =>
        Effect.fail(HouseholdError.make({ reason: "offline", detail: "offline" })),
      regenerateEnrichment: () => Effect.void,
      signIn: Effect.void,
      signOut: Effect.void,
      members: Effect.fail(HouseholdError.make({ reason: "offline", detail: "offline" })),
      invite: () => Effect.void,
      decide: () => Effect.void,
      remove: () => Effect.void,
    }),
  );
  return components.App.pipe(
    Component.provide(
      Layer.merge(
        Perform.layer.pipe(Layer.merge(PhotoWork.layer), Layer.provideMerge(layer)),
        ChooseLanguage.layer,
      ),
    ),
  );
};
const App = appFor([milk]);

test("a native checkbox records the purchase and leaves the tick to the store", async () => {
  const body = document.body;
  const tick = () => {
    const box = body.querySelector('input[type="checkbox"][aria-label="Koupit Mléko"]');
    return box instanceof HTMLInputElement ? box : undefined;
  };
  const press = (name: string) =>
    Arr.findFirst(
      Array.from(body.querySelectorAll("button")),
      (button) => Str.trim(button.textContent ?? "") === name,
    )
      .pipe(Option.getOrUndefined)
      ?.click();
  await BrowserHost.mount(App, {}, body).pipe(
    Layer.build,
    Effect.andThen(Effect.sleep("20 millis")),
    Effect.andThen(
      Effect.sync(() => {
        expect(body.querySelector("h1")?.textContent).toBe("Domů");
        press("Otevřít nákup");
      }),
    ),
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

test("when everything is bought, the above-fold pane fills the scroller and keeps the basket and controls intact", async () => {
  const body = document.body;
  body.replaceChildren();
  sent.length = 0;
  const scrolled: Array<ScrollIntoViewOptions | boolean | undefined> = [];
  const originalScroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = (arg) => {
    scrolled.push(arg);
  };
  await BrowserHost.mount(appFor([milk, boughtMilk]), {}, body).pipe(
    Layer.build,
    Effect.andThen(Effect.sleep("20 millis")),
    Effect.andThen(
      Effect.sync(() => {
        const screen = body.querySelector('section[aria-label="Nákupní seznam"]');
        const scroller = screen?.firstElementChild;
        const aboveFold = scroller?.firstElementChild;
        const basket = body.querySelector('section[aria-label="V košíku"]');
        const form = body.querySelector('form[aria-label="Přidat položku"]');
        const undo = basket?.querySelector("button");
        expect(scroller?.className).toContain("overflow-y-auto");
        expect(aboveFold?.className).toContain("min-h-full");
        expect(aboveFold?.textContent).toContain("Všechno koupeno");
        expect(aboveFold?.contains(basket ?? null)).toBe(false);
        expect(scroller?.contains(basket ?? null)).toBe(true);
        expect(scroller?.contains(form ?? null)).toBe(false);
        expect(scrolled).toContainEqual({ block: "end", behavior: "instant" });
        if (undo instanceof HTMLElement) undo.click();
      }),
    ),
    Effect.andThen(Effect.sleep("20 millis")),
    Effect.scoped,
    Effect.ensuring(
      Effect.sync(() => {
        HTMLElement.prototype.scrollIntoView = originalScroll;
      }),
    ),
    Effect.runPromise,
  );
  expect(sent).toMatchObject([{ kind: "undo", purchase: "pm" }]);
});

test("closing the new-ingredient modal restores focus without reopening the ingredient listbox", async () => {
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
    const input = find("#ingredient-0-input");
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
    Effect.andThen(
      Effect.sync(() => {
        const input = field();
        if (input === undefined) return;
        input.focus();
        input.value = "Koriandr";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }),
    ),
    Effect.andThen(settle),
    Effect.andThen(Effect.sync(() => find('[role="option"]')?.click())),
    Effect.andThen(settle),
    Effect.andThen(
      Effect.sync(() => {
        const modal = find('dialog[aria-label="Nová surovina"]');
        expect(modal?.hasAttribute("open")).toBe(true);
        expect(modal?.className).toContain("max-w-none");
        expect(modal?.className).toContain("tablet:max-w-xl");
        expect(modal?.className).toContain("tablet:m-auto");
        press("Přidat surovinu");
      }),
    ),
    Effect.andThen(settle),
    Effect.andThen(
      Effect.sync(() => {
        expect(find('dialog[aria-label="Nová surovina"]')?.hasAttribute("open")).toBe(false);
        // Simulate native dialog.close() restoring focus to the ingredient input.
        field()?.focus();
      }),
    ),
    Effect.andThen(settle),
    Effect.andThen(
      Effect.sync(() => {
        expect(find("#ingredient-0-options")).toBeUndefined();
        // Clicking the input afterward opens the listbox normally.
        field()?.click();
      }),
    ),
    Effect.andThen(settle),
    Effect.andThen(Effect.sync(() => expect(find("#ingredient-0-options")).toBeDefined())),
    Effect.scoped,
    Effect.runPromise,
  );
});
