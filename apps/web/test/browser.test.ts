import { afterAll, expect, setSystemTime, test } from "bun:test";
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
import { Perform, RequestRecipeImage } from "../src/app/perform";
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
      enrichmentSettings: Effect.fail(
        HouseholdError.make({ reason: "offline", detail: "offline" }),
      ),
      updateEnrichmentSettings: () =>
        Effect.fail(HouseholdError.make({ reason: "offline", detail: "offline" })),
      regenerateRecipeImage: () => Effect.succeed({ queued: true }),
      signIn: Effect.void,
      signOutSnapshot: Effect.succeed({ pending: 0, membership: "me", sessionEpoch: 1 }),
      signOut: () => Effect.succeed({ kind: "signed-out" }),
      members: Effect.fail(HouseholdError.make({ reason: "offline", detail: "offline" })),
      invite: () => Effect.void,
      decide: () => Effect.void,
      remove: () => Effect.void,
    }),
  );
  return components.App.pipe(
    Component.provide(
      Perform.layer.pipe(
        Layer.merge(RequestRecipeImage.layer),
        Layer.provideMerge(layer),
        Layer.merge(ChooseLanguage.layer),
      ),
    ),
  );
};
const App = appFor([milk]);

const openTab = (name: string) => {
  for (const button of document.querySelectorAll<HTMLButtonElement>("nav button")) {
    if (Str.trim(button.textContent ?? "") === name) button.click();
  }
};

test("pantry keeps searchable purchases and merge controls below the empty suggestions pane", async () => {
  document.body.replaceChildren();
  const bread = op({ kind: "add", item: "bread", name: "Chléb", unit: "ks", amount: 1 });
  await BrowserHost.mount(appFor([milk, boughtMilk, bread]), {}, document.body).pipe(
    Layer.build,
    Effect.andThen(Effect.sleep("20 millis")),
    Effect.andThen(Effect.sync(() => openTab("Spíž"))),
    Effect.andThen(Effect.sleep("20 millis")),
    Effect.andThen(
      Effect.sync(() => {
        const scroller = document.querySelector('section[aria-label="Spíž"]')?.firstElementChild;
        const above = scroller?.firstElementChild;
        const below = above?.nextElementSibling;
        expect(scroller?.className).toContain("overflow-y-auto");
        expect(above?.className).toContain("min-h-full");
        expect(above?.textContent).toContain("Zatím není potřeba nic doplnit");
        expect(below?.querySelector('input[type="search"]')).toBeTruthy();
        expect(below?.querySelector('[aria-label="Znovu přidat Mléko"]')).toBeTruthy();
        expect(below?.textContent).toContain("Sloučit duplikáty");
      }),
    ),
    Effect.scoped,
    Effect.runPromise,
  );
});

test("only becoming visible refreshes the completed basket", async () => {
  document.body.replaceChildren();
  const basket = () => document.querySelector('section[aria-label="V košíku"]');
  const visibility = (value: DocumentVisibilityState) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value });
    document.dispatchEvent(new Event("visibilitychange"));
  };
  await BrowserHost.mount(appFor([milk, boughtMilk]), {}, document.body).pipe(
    Layer.build,
    Effect.andThen(Effect.sleep("20 millis")),
    Effect.andThen(Effect.sync(() => openTab("Nákup"))),
    Effect.andThen(Effect.sleep("20 millis")),
    Effect.andThen(
      Effect.sync(() => {
        expect(basket()).toBeTruthy();
        setSystemTime(boughtMilk.at + 21 * 60_000);
        visibility("hidden");
      }),
    ),
    Effect.andThen(Effect.sleep("20 millis")),
    Effect.andThen(
      Effect.sync(() => {
        expect(basket()).toBeTruthy();
        visibility("visible");
      }),
    ),
    Effect.andThen(Effect.sleep("20 millis")),
    Effect.andThen(Effect.sync(() => expect(basket()).toBeNull())),
    Effect.scoped,
    Effect.ensuring(
      Effect.sync(() => {
        setSystemTime();
        Reflect.deleteProperty(document, "visibilityState");
      }),
    ),
    Effect.runPromise,
  );
});

test("a native checkbox records the purchase and leaves the tick to the store", async () => {
  document.body.replaceChildren();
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
    Effect.andThen(Effect.sync(() => press("Kuchařka"))),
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

test("recipe editor opens as a centered modal with no manual photo controls", async () => {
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
    Effect.andThen(Effect.sync(() => press("Kuchařka"))),
    Effect.andThen(settle),
    Effect.andThen(Effect.sync(() => press("+ Nový recept"))),
    Effect.andThen(settle),
    Effect.andThen(
      Effect.sync(() => {
        const editor = dialogOf("Nový recept");
        expect(editor?.hasAttribute("open")).toBe(true);
        expect(editor?.getAttribute("closedby")).toBeNull();
        expect(editor?.className).toContain("m-auto");
        expect(body.querySelector('button[aria-label="Přidat fotku jídla"]')).toBeNull();
        expect(dialogOf("Fotka jídla")).toBeUndefined();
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
    Effect.andThen(Effect.sync(() => openTab("Nákup"))),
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

test("typing an unknown ingredient keeps the suggestions listbox closed and opens no modal", async () => {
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
    Effect.andThen(Effect.sync(() => press("Kuchařka"))),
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
    Effect.andThen(
      Effect.sync(() => {
        expect(find("#ingredient-0-options")).toBeUndefined();
        expect(find('dialog[aria-label="Nová surovina"]')).toBeUndefined();
      }),
    ),
    Effect.scoped,
    Effect.runPromise,
  );
});

test("existing recipe editor image exposes accessible corner control opening the image modal", async () => {
  const body = document.body;
  body.replaceChildren();
  const dish = op({
    kind: "recipe",
    recipe: "r1",
    base: "",
    name: "Lívance",
    photo: "cover-1",
    ingredients: [{ item: "milk", name: "Mléko", unit: "l", amount: 1 }],
  });
  const press = (name: string) =>
    Arr.findFirst(
      Array.from(body.querySelectorAll("button")),
      (button) => Str.trim(button.textContent ?? "") === name,
    )
      .pipe(Option.getOrUndefined)
      ?.click();
  const settle = Effect.sleep("20 millis");
  await BrowserHost.mount(appFor([milk, dish]), {}, body).pipe(
    Layer.build,
    Effect.andThen(settle),
    Effect.andThen(Effect.sync(() => press("Kuchařka"))),
    Effect.andThen(settle),
    Effect.andThen(Effect.sync(() => press("Lívance"))),
    Effect.andThen(settle),
    Effect.andThen(Effect.sync(() => press("Upravit"))),
    Effect.andThen(settle),
    Effect.andThen(
      Effect.sync(() => {
        const corner = Arr.findFirst(
          Array.from(body.querySelectorAll("button")),
          (button) => Str.trim(button.textContent ?? "") === "Přegenerovat obrázek",
        ).pipe(Option.getOrUndefined);
        expect(corner).toBeDefined();
        expect(corner?.getAttribute("aria-haspopup")).toBe("dialog");
        corner?.click();
      }),
    ),
    Effect.andThen(settle),
    Effect.andThen(
      Effect.sync(() => {
        const modal = body.querySelector('dialog[aria-label="Obrázek receptu"]');
        expect(modal?.hasAttribute("open")).toBe(true);
        const textarea = modal?.querySelector("textarea#recipe-image-instructions");
        expect(textarea?.getAttribute("maxlength")).toBe("500");
        // Legacy photo offers regenerate only (no adjust radio button) and no file upload or detach.
        expect(modal?.querySelector('input[type="radio"]')).toBeNull();
        expect(modal?.querySelector('input[type="file"]')).toBeNull();
      }),
    ),
    Effect.scoped,
    Effect.runPromise,
  );
});
