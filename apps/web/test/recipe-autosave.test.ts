import { describe, expect, test } from "bun:test";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import {
  type EnrichmentManifest,
  emptyEnrichmentManifest,
} from "../../../packages/core/src/enrichment";
import { smartLaunchTarget } from "../../../packages/core/src/home";
import type { Operation } from "../../../packages/core/src/operations";
import { Action, EditOrigin } from "../src/app/messages";
import { Perform, RequestRecipeImage } from "../src/app/perform";
import { Household, HouseholdError, type Intent } from "../src/household";
import { projection } from "../src/present";
import { load } from "./etsx";
import { by, op, ready } from "./fixtures";

const { components } = await load();
const { Msg } = await import("../src/app/messages");
const { EditDelay } = await import("../src/app/autosave");
const { RevealNext, RevealOption } = await import("../src/ui/reveal.etsx");

const run = (effect: Effect.Effect<void, never, Scope.Scope>) =>
  effect.pipe(Effect.scoped, Effect.runPromise);

const button = (name: string) => HtmlLocator.role("button", { name });
const textbox = (name: string) => HtmlLocator.role("textbox", { name });
const combobox = (name: string) => HtmlLocator.role("combobox", { name });

const performArgs = Schema.decodeUnknownOption(
  Schema.Struct({ action: Action, origin: Schema.optional(EditOrigin) }),
);

type OpPayload = Parameters<ReturnType<typeof by>>[0];

const must = <A>(value: A | undefined, label: string): A => {
  if (value === undefined) throw new Error(`Missing ${label}`);
  return value;
};

/**
 * Full-loop web autosave harness: wires the real App component (HtmlScene) to the real Perform
 * service layer and an in-memory reactive household journal, with explicit control over remote
 * operations, queue draining, and message delivery order.
 */
function makeAutosaveHarness(input: {
  readonly operations: readonly Operation[];
  readonly manifest?: EnrichmentManifest;
}) {
  const operations: Operation[] = [...input.operations];
  let manifest: EnrichmentManifest = input.manifest ?? emptyEnrichmentManifest;
  let membership = "me";
  let failNextSend = false;
  let seed = 1;
  const sent: Intent[] = [];

  const household = Household.of({
    states: Stream.sync(() => ({
      ...ready([...operations]),
      membership,
    })),
    enrichments: Stream.sync(() => ({ manifest, blobs: {} })),
    send: (intent) =>
      Effect.suspend(() => {
        if (failNextSend) {
          failNextSend = false;
          return Effect.fail(HouseholdError.make({ reason: "stale", detail: "write failed" }));
        }
        sent.push(intent);
        const trip = projection(operations).trip;
        operations.push(by({ membership, trip })(intent));
        return Effect.void;
      }),
    sync: Effect.void,
    enrichmentSettings: Effect.fail(HouseholdError.make({ reason: "offline", detail: "offline" })),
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
  });

  const layer = Perform.layer.pipe(Layer.provide(Layer.succeed(Household, household)));
  const currentState = () => ({ ...ready([...operations]), membership });

  const open = Effect.gen(function* () {
    const context = yield* Layer.build(layer);
    const scene = yield* HtmlScene.make(components.App, {});
    scene.subscription("client", Msg.ChangedClient({ state: currentState() }));
    if (manifest.revision > 0) {
      scene.subscription("enrichment", Msg.ChangedEnrichment({ manifest, blobs: {} }));
    }
    if (
      smartLaunchTarget({
        projection: projection(operations),
        membership,
      }) === "home"
    ) {
      scene.resolve(Perform, Msg.SucceededAction({ action: "LoadMembers" }));
      scene.click(button("Nákup"));
    }

    const syncClient = () => {
      scene.subscription("client", Msg.ChangedClient({ state: currentState() }));
    };

    const nextPerform = () =>
      Arr.findFirst(
        scene.pending,
        (entry) => entry.status === "running" && entry.command.name === "namko/Perform",
      ).pipe(Option.getOrUndefined);

    const drainOne = Effect.fn("drainOne")(function* (options?: {
      readonly order?: "client-first" | "success-first" | "defer-client";
    }) {
      const running = must(nextPerform(), "running Perform command");
      const decoded = must(
        Option.getOrUndefined(performArgs(running.command.args)),
        "decoded Perform args",
      );
      const message = yield* Perform.make(decoded).effect.pipe(
        Effect.provide(context),
        Random.withSeed(++seed),
      );
      const order = options?.order ?? "client-first";
      if (order === "client-first") {
        syncClient();
        scene.resolve(Perform, message);
      } else if (order === "success-first") {
        scene.resolve(Perform, message);
        syncClient();
      } else {
        scene.resolve(Perform, message);
      }
      return message;
    });

    const drainAll = Effect.fn("drainAll")(function* () {
      while (nextPerform() !== undefined) {
        yield* drainOne();
      }
    });

    const remote = (
      member: string,
      payload: OpPayload,
      options?: { readonly publish?: boolean },
    ) => {
      const trip = projection(operations).trip;
      const recorded = by({ membership: member, trip })(payload);
      operations.push(recorded);
      if (options?.publish !== false) syncClient();
      return recorded;
    };

    const shop = () => projection(operations);
    const recipe = (id: string) =>
      must(
        Arr.findFirst(shop().recipes, (r) => r.recipe === id).pipe(Option.getOrUndefined),
        `recipe ${id}`,
      );

    return {
      scene,
      sent,
      operations,
      syncClient,
      drainOne,
      drainAll,
      remote,
      shop,
      recipe,
      setFailNextSend: (value: boolean) => {
        failNextSend = value;
      },
      setManifest: (next: EnrichmentManifest) => {
        manifest = next;
        scene.subscription("enrichment", Msg.ChangedEnrichment({ manifest, blobs: {} }));
      },
      setMembership: (next: string) => {
        membership = next;
        syncClient();
      },
    };
  });

  return open;
}

const initialRecipe = () =>
  op({
    kind: "recipe",
    recipe: "r1",
    base: "",
    name: "Bramboráky",
    ingredients: [{ item: "potato", name: "Brambory", unit: "kg", amount: 1 }],
  });

describe("web recipe autosave integration", () => {
  test("scenario 1: saving a new ingredient, renaming it remotely, then changing only amount reuses the item without conflict", () =>
    run(
      Effect.gen(function* () {
        const base = initialRecipe();
        const h = yield* makeAutosaveHarness({ operations: [base] });
        const { scene } = h;

        scene.click(button("Kuchařka")).click(button("Bramboráky")).click(button("Upravit"));
        // Type and save a brand-new ingredient "Mrkev".
        scene.type(combobox("Surovina"), "Mrkev").type(textbox("Množství"), "1");
        scene.resolve(EditDelay, Msg.EditPaused());
        yield* h.drainAll();

        const carrotId = must(h.recipe("r1").ingredients[0]?.item, "minted carrot id");
        expect(carrotId).not.toBe("potato");
        expect(h.shop().catalog.get(carrotId)).toBe("Mrkev");

        // Second membership renames that household item from Mrkev to Karotka.
        h.remote("other", {
          kind: "add",
          item: carrotId,
          name: "Karotka",
          unit: "",
          amount: null,
        });
        expect(h.shop().catalog.get(carrotId)).toBe("Karotka");

        // Change ONLY amount in the still-open editor.
        scene.type(textbox("Množství"), "2");
        scene.resolve(EditDelay, Msg.EditPaused());
        yield* h.drainAll();

        expect(h.shop().conflicts).toEqual([]);
        expect([...h.shop().catalog.entries()]).toEqual([
          ["potato", "Brambory"],
          [carrotId, "Karotka"],
        ]);
        expect(h.recipe("r1").ingredients).toEqual([
          { item: carrotId, name: "Karotka", unit: "kg", amount: 2 },
        ]);

        scene.click(button("Zavřít")).expectNone();
      }),
    ));

  test("scenario 2: a quantity edit queued behind a save using a translated alias rebases cleanly without conflict", () =>
    run(
      Effect.gen(function* () {
        const milk = op({ kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 1 });
        const base = initialRecipe();
        const manifest: EnrichmentManifest = {
          ...emptyEnrichmentManifest,
          revision: 1,
          translations: { "ingredient:milk": { uk: "Молоко" } },
          translationMeta: {
            "ingredient:milk": { sourceText: "Mléko", sourceLocale: "cs" },
          },
        };
        const h = yield* makeAutosaveHarness({ operations: [milk, base], manifest });
        const { scene } = h;

        scene.expectMount(RevealNext({ key: "milk/l/1/0" }));
        scene.click(button("Kuchařka")).click(button("Bramboráky")).click(button("Upravit"));
        // Save 1: type translated alias "Молоко" and queue it WITHOUT draining Perform yet.
        scene
          .type(combobox("Surovina"), "Молоко")
          .expectMount(RevealOption({ key: "ingredient-0-options" }))
          .type(textbox("Množství"), "1")
          .type(combobox("Jednotka"), "l")
          .expectMount(RevealOption({ key: "unit-0-options" }));
        scene.keydown(combobox("Jednotka"), "Escape");
        scene.resolve(EditDelay, Msg.EditPaused());

        // Save 2: change ONLY quantity to 2 while Save 1 is still queued.
        scene.type(textbox("Množství"), "2");
        scene.resolve(EditDelay, Msg.EditPaused());

        // Both saves are queued; drain them serially through real Perform.layer.
        expect(
          Arr.filter(scene.pending, (entry) => entry.command.name === "namko/Perform"),
        ).toHaveLength(2);
        yield* h.drainAll();

        expect(h.shop().conflicts).toEqual([]);
        expect(h.recipe("r1").ingredients).toEqual([
          { item: "milk", name: "Mléko", unit: "l", amount: 2 },
        ]);
        expect([...h.shop().catalog.keys()]).toEqual(["milk", "potato"]);

        // Even if milk is renamed remotely (invalidating the alias), another quantity edit still reuses milk.
        h.remote("other", {
          kind: "add",
          item: "milk",
          name: "Plnotučné mléko",
          unit: "",
          amount: null,
        });
        scene.type(textbox("Množství"), "3");
        scene.resolve(EditDelay, Msg.EditPaused());
        yield* h.drainAll();

        expect(h.shop().conflicts).toEqual([]);
        expect(h.recipe("r1").ingredients).toEqual([
          { item: "milk", name: "Plnotučné mléko", unit: "l", amount: 3 },
        ]);
      }),
    ));

  test("a quantity edit queued behind a new ingredient save survives a remote rename between queued writes", () =>
    run(
      Effect.gen(function* () {
        const base = initialRecipe();
        const h = yield* makeAutosaveHarness({ operations: [base] });
        const { scene } = h;

        scene.click(button("Kuchařka")).click(button("Bramboráky")).click(button("Upravit"));
        // Queue Save 1 (new item Mrkev, qty 1) and Save 2 (qty 2) before Save 1 runs.
        scene.type(combobox("Surovina"), "Mrkev").type(textbox("Množství"), "1");
        scene.resolve(EditDelay, Msg.EditPaused());
        scene.type(textbox("Množství"), "2");
        scene.resolve(EditDelay, Msg.EditPaused());

        // Drain Save 1 -> mints carrotId.
        yield* h.drainOne();
        const carrotId = must(h.recipe("r1").ingredients[0]?.item, "minted carrot id");

        // Second membership renames carrotId to Karotka BEFORE Save 2 executes from the queue.
        h.remote("other", {
          kind: "add",
          item: carrotId,
          name: "Karotka",
          unit: "",
          amount: null,
        });

        // Drain Save 2 -> must rebase onto Save 1, reuse carrotId, preserve Karotka, no conflict.
        yield* h.drainOne();

        expect(h.shop().conflicts).toEqual([]);
        expect([...h.shop().catalog.entries()]).toEqual([
          ["potato", "Brambory"],
          [carrotId, "Karotka"],
        ]);
        expect(h.recipe("r1").ingredients).toEqual([
          { item: carrotId, name: "Karotka", unit: "kg", amount: 2 },
        ]);
      }),
    ));

  test("preserves intervening edits while an autosave commits, including when SucceededAction beats ChangedClient", () =>
    run(
      Effect.gen(function* () {
        const base = initialRecipe();
        const h = yield* makeAutosaveHarness({ operations: [base] });
        const { scene } = h;

        scene.click(button("Kuchařka")).click(button("Bramboráky")).click(button("Upravit"));
        scene.type(combobox("Surovina"), "Mrkev").type(textbox("Množství"), "1");
        scene.resolve(EditDelay, Msg.EditPaused());

        // Before Save 1 commits, user changes amount to 2.
        scene.type(textbox("Množství"), "2");
        // Deliver SucceededAction BEFORE ChangedClient catches up.
        yield* h.drainOne({ order: "defer-client" });

        // Intervening amount edit stays intact in the input.
        scene.expect(textbox("Množství")).toHaveValue("2");
        // Pausing before ChangedClient must not falsely flag the newly minted item as stale.
        scene.resolve(EditDelay, Msg.EditPaused());
        scene.expect(Locator.text("už v domácnosti není")).toBeAbsent();

        yield* h.drainAll();
        const carrotId = must(h.recipe("r1").ingredients[0]?.item, "minted carrot id");
        expect(h.shop().conflicts).toEqual([]);
        expect(h.recipe("r1").ingredients).toEqual([
          { item: carrotId, name: "Mrkev", unit: "kg", amount: 2 },
        ]);

        // Intervening ingredient name edit while a save is in flight is never overwritten by the commit.
        scene.click(button("+ Další surovina"));
        const secondName = Locator.attr("id", "ingredient-1-input");
        scene.type(secondName, "Kopr").fire(secondName, "focusout", { within: false });
        scene.resolve(EditDelay, Msg.EditPaused());

        // Before Kopr commits, user replaces it with Petržel.
        scene.type(secondName, "Petržel").fire(secondName, "focusout", { within: false });
        yield* h.drainOne();
        scene.expect(secondName).toHaveValue("Petržel");

        scene.resolve(EditDelay, Msg.EditPaused());
        yield* h.drainAll();
        expect(h.shop().conflicts).toEqual([]);
        expect(Arr.map(h.recipe("r1").ingredients, (i) => i.name)).toEqual(["Mrkev", "Petržel"]);
      }),
    ));

  test("preserves genuine recipe conflicts on competing ingredient or name edits, even across unrelated saves", () =>
    run(
      Effect.gen(function* () {
        const base = initialRecipe();
        const h = yield* makeAutosaveHarness({ operations: [base] });
        const { scene } = h;

        scene.click(button("Kuchařka")).click(button("Bramboráky")).click(button("Upravit"));
        // First save a new ingredient cleanly.
        scene.type(combobox("Surovina"), "Mrkev").type(textbox("Množství"), "1");
        scene.resolve(EditDelay, Msg.EditPaused());
        yield* h.drainAll();
        const carrotId = must(h.recipe("r1").ingredients[0]?.item, "minted carrot id");
        const afterCarrotBase = h.recipe("r1").base;

        // Another membership concurrently edits recipe r1's ingredients (adds Cibule).
        h.remote("other", {
          kind: "recipe",
          recipe: "r1",
          base: afterCarrotBase,
          ingredients: [
            { item: carrotId, name: "Mrkev", unit: "kg", amount: 1 },
            { item: "onion", name: "Cibule", unit: "ks", amount: 2 },
          ],
        });

        // Local user edits ONLY the recipe name -> merges cleanly without clobbering Cibule.
        scene.type(textbox("Název jídla"), "Mrkvové placky");
        scene.resolve(EditDelay, Msg.EditPaused());
        yield* h.drainAll();
        expect(h.shop().conflicts).toEqual([]);
        expect(h.recipe("r1").name).toBe("Mrkvové placky");
        expect(Arr.map(h.recipe("r1").ingredients, (i) => i.item)).toEqual([carrotId, "onion"]);

        // Local user then edits ingredients without having seen Cibule -> genuine conflict!
        scene.type(textbox("Množství"), "3");
        scene.resolve(EditDelay, Msg.EditPaused());
        yield* h.drainAll();
        expect(h.shop().conflicts).toHaveLength(1);
        expect(h.shop().conflicts[0]?.id).toContain("ingredients");

        // Editing ingredients again while the conflict is unresolved must not silently overwrite Cibule.
        scene.type(textbox("Množství"), "4");
        scene.resolve(EditDelay, Msg.EditPaused());
        yield* h.drainAll();
        expect(h.shop().conflicts).toHaveLength(2);
        expect(Arr.map(h.recipe("r1").ingredients, (i) => i.item)).toEqual([carrotId, "onion"]);
      }),
    ));

  test("splits simultaneous name and ingredient edits when bases diverge and recovers cleanly from write failure", () =>
    run(
      Effect.gen(function* () {
        const base = initialRecipe();
        const h = yield* makeAutosaveHarness({ operations: [base] });
        const { scene } = h;

        scene.click(button("Kuchařka")).click(button("Bramboráky")).click(button("Upravit"));
        // Remote membership renames recipe concurrently.
        h.remote("other", {
          kind: "recipe",
          recipe: "r1",
          base: base.id,
          name: "Křupavé bramboráky",
        });

        // Local edits BOTH name (competing) and ingredients (clean) in one pause.
        scene.type(textbox("Název jídla"), "Placky").type(textbox("Množství"), "2");
        scene.resolve(EditDelay, Msg.EditPaused());
        yield* h.drainAll();

        // Ingredients merged cleanly to 2, while name raised a genuine conflict.
        expect(h.recipe("r1").ingredients[0]?.amount).toBe(2);
        expect(h.recipe("r1").name).toBe("Křupavé bramboráky");
        expect(h.shop().conflicts).toHaveLength(1);
        expect(h.shop().conflicts[0]?.id).toContain("name");

        // Transient failure on a subsequent ingredient edit preserves already-committed state and retries on close.
        h.setFailNextSend(true);
        scene.type(textbox("Množství"), "5");
        scene.resolve(EditDelay, Msg.EditPaused());
        yield* h.drainAll();
        scene.expect(Locator.text("Změny se nepodařilo uložit.")).toExist();
        expect(h.recipe("r1").ingredients[0]?.amount).toBe(2);

        scene.click(button("Zavřít"));
        yield* h.drainAll();
        expect(h.recipe("r1").ingredients[0]?.amount).toBe(5);
      }),
    ));

  test("recipe edits save before the image request completes", () =>
    run(
      Effect.gen(function* () {
        const heroSha = Str.repeat(64)("a");
        const withPhoto = op({
          kind: "recipe",
          recipe: "r1",
          base: "",
          name: "Bramboráky",
          photo: "legacy-1",
          ingredients: [{ item: "potato", name: "Brambory", unit: "kg", amount: 1 }],
        });
        const manifest: EnrichmentManifest = {
          ...emptyEnrichmentManifest,
          revision: 2,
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
                hero: { sha256: heroSha, contentType: "image/webp", width: 1200, height: 800 },
              },
            },
          },
        };
        const h = yield* makeAutosaveHarness({ operations: [withPhoto], manifest });
        const { scene } = h;
        scene.subscription(
          "enrichment",
          Msg.ChangedEnrichment({ manifest, blobs: { [heroSha]: "blob:hero-r1" } }),
        );

        scene.click(button("Kuchařka")).click(button("Bramboráky")).click(button("Upravit"));
        // Start editing name (schedules EditDelay), then open & submit image adjustment.
        scene.type(textbox("Název jídla"), "Zlatavé bramboráky");
        scene.click(button("Upravit obrázek"));
        const imageDialog = HtmlLocator.role("dialog", { name: "Obrázek receptu" });
        scene.type(
          Locator.inside(imageDialog, textbox("Pokyny (nepovinné)")),
          "  křupavější okraje  ",
        );
        scene.click(Locator.inside(imageDialog, button("Upravit obrázek")));
        // Drain only the journal queue while the network request remains pending.
        scene.resolve(EditDelay, Msg.EditPaused());
        yield* h.drainAll();

        expect(h.recipe("r1").name).toBe("Zlatavé bramboráky");
        scene.expectHas(RequestRecipeImage);
        scene.resolve(RequestRecipeImage, Msg.RecipeImageResult({ recipe: "r1", failure: null }));
        scene.expect(Locator.text("Nový obrázek je ve frontě.")).toExist();
        scene.expect(textbox("Název jídla")).toHaveValue("Zlatavé bramboráky");

        // Subsequent ingredient edit still autosaves cleanly on close.
        scene.type(textbox("Množství"), "2");
        scene.click(button("Zavřít"));
        yield* h.drainAll();
        expect(h.recipe("r1").ingredients[0]?.amount).toBe(2);
      }),
    ));
});

test("retyping the current ingredient and finishing the field binds its ID even if the operation is a noop", () =>
  run(
    Effect.gen(function* () {
      const h = yield* makeAutosaveHarness({ operations: [initialRecipe()] });
      const { scene } = h;
      scene.click(button("Kuchařka")).click(button("Bramboráky")).click(button("Upravit"));
      const input = combobox("Surovina");
      scene
        .type(input, "brambory")
        .expectMount(RevealOption({ key: "ingredient-0-options" }))
        .keydown(input, "Escape")
        .resolve(EditDelay, Msg.EditPaused());
      yield* h.drainAll();
      expect(h.sent).toEqual([]);
      h.remote("other", {
        kind: "set",
        item: "potato",
        name: "Nové brambory",
        unit: "",
        amount: null,
        photoOnly: true,
      });
      expect(h.shop().catalog.get("potato")).toBe("Nové brambory");
      scene.type(textbox("Množství"), "2").resolve(EditDelay, Msg.EditPaused());
      yield* h.drainAll();
      expect(h.recipe("r1").ingredients).toEqual([
        { item: "potato", name: "Nové brambory", amount: 2, unit: "kg" },
      ]);
    }),
  ));
