import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { homeDashboard, smartLaunchTarget } from "../src/home";
import { projectAt } from "../src/list";
import type { Intent, Operation } from "../src/operations";

const DAY = 86_400_000;
let seq = 0;
const op = (
  fields: Intent & {
    readonly id?: string;
    readonly membership?: string;
    readonly trip?: number;
    readonly at?: number;
    readonly seen?: string[];
  },
): Operation => ({
  v: 1,
  id: fields.id ?? `op-${++seq}`,
  membership: fields.membership ?? "me",
  trip: fields.trip ?? 0,
  at: fields.at ?? seq * 1000,
  ...fields,
});

const recipe = (id: string, name: string, item: string, itemName: string, photo = "") =>
  op({
    kind: "recipe",
    recipe: id,
    base: "",
    name,
    photo,
    ingredients: [{ item, name: itemName, amount: 1, unit: "l" }],
  });

const dueMilkHistory = (): Operation[] => [
  op({ kind: "add", item: "milk", name: "Mléko", amount: 2, unit: "l", trip: 0, at: DAY }),
  op({
    kind: "buy",
    item: "milk",
    amount: 2,
    unit: "l",
    purchase: "b1",
    trip: 0,
    at: DAY + 10,
  }),
  op({ kind: "finish", everyone: true, trip: 0, at: DAY + 20 }),
  op({ kind: "add", item: "milk", name: "Mléko", amount: 2, unit: "l", trip: 1, at: 5 * DAY }),
  op({
    kind: "buy",
    item: "milk",
    amount: 2,
    unit: "l",
    purchase: "b2",
    trip: 1,
    at: 5 * DAY + 10,
  }),
  op({ kind: "finish", everyone: true, trip: 1, at: 5 * DAY + 20 }),
];

describe("smartLaunchTarget", () => {
  test("opens shopping list only when this member joined or ticked and has not finished", () => {
    const idle = projectAt(10 * DAY)([
      op({ kind: "add", item: "milk", name: "Mléko", amount: 1, unit: "l" }),
    ]);
    expect(smartLaunchTarget({ projection: idle, membership: "me" })).toBe("home");
    expect(smartLaunchTarget({ projection: idle, membership: "" })).toBe("home");

    const otherShopping = projectAt(10 * DAY)([
      op({ kind: "add", item: "milk", name: "Mléko", amount: 1, unit: "l" }),
      op({ kind: "join", membership: "partner" }),
    ]);
    expect(smartLaunchTarget({ projection: otherShopping, membership: "me" })).toBe("home");
    expect(smartLaunchTarget({ projection: otherShopping, membership: "partner" })).toBe("list");

    const meShopping = projectAt(10 * DAY)([
      op({ kind: "add", item: "milk", name: "Mléko", amount: 2, unit: "l" }),
      op({ kind: "buy", item: "milk", amount: 1, unit: "l", purchase: "p1", membership: "me" }),
    ]);
    expect(smartLaunchTarget({ projection: meShopping, membership: "me" })).toBe("list");

    const meFinishedWaiting = projectAt(10 * DAY)([
      op({ kind: "add", item: "milk", name: "Mléko", amount: 2, unit: "l" }),
      op({ kind: "join", membership: "me" }),
      op({ kind: "join", membership: "partner" }),
      op({ kind: "finish", everyone: false, membership: "me" }),
    ]);
    expect(smartLaunchTarget({ projection: meFinishedWaiting, membership: "me" })).toBe("home");
  });
});

describe("homeDashboard", () => {
  test("returns empty onboarding state for a brand-new household", () => {
    const projection = projectAt(250)([]);
    expect(
      homeDashboard({
        projection,
        membership: "me",
        pendingClosure: false,
        pendingRequests: [],
      }),
    ).toEqual({ state: "empty", pendingClosure: false });
  });

  test("surfaces pending access requests even on an otherwise empty household", () => {
    const projection = projectAt(250)([]);
    const result = homeDashboard({
      projection,
      membership: "me",
      pendingClosure: false,
      pendingRequests: [{ id: "req-1", name: "Marta" }],
    });
    expect(result.state).toBe("active");
    if (result.state !== "active") throw new Error("expected active");
    expect(result.heroes[0]).toEqual({ kind: "requests", count: 1, firstName: "Marta" });
  });

  test("returns caughtUp when meals are planned and checked with everything in stock", () => {
    const projection = projectAt(250)([
      recipe("r1", "Boršč", "milk", "Mléko"),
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
    ]);
    expect(
      homeDashboard({
        projection,
        membership: "me",
        pendingClosure: true,
        pendingRequests: [],
      }),
    ).toEqual({ state: "caughtUp", planned: 1, pendingClosure: true });
  });

  test("prioritizes shopping ahead of cooking and pantry, with horizontal strips for cooking and pantry", () => {
    const projection = projectAt(12 * DAY)([
      ...dueMilkHistory(),
      recipe("r1", "Boršč", "beet", "Řepa", "photo-r1"),
      recipe("r2", "Mléčná rýže", "butter", "Máslo"),
      op({ kind: "plan", recipe: "r1", batch: "batch-1", multiplier: 1, trip: 1, at: 5 * DAY }),
      op({ kind: "plan", recipe: "r2", batch: "batch-2", multiplier: 0.5, trip: 1, at: 5 * DAY }),
      op({
        kind: "add",
        item: "butter",
        name: "Máslo",
        amount: 250,
        unit: "g",
        trip: 1,
        at: 5 * DAY,
      }),
      op({
        kind: "add",
        item: "bread",
        name: "Chléb",
        amount: 1,
        unit: "ks",
        trip: 2,
        at: 6 * DAY,
      }),
    ]);

    const result = homeDashboard({
      projection,
      membership: "me",
      pendingClosure: false,
      pendingRequests: [],
    });
    expect(result.state).toBe("active");
    if (result.state !== "active") throw new Error("expected active");
    expect(result.heroes).toEqual([{ kind: "shop", remaining: 2, bought: 0 }]);
    expect(Arr.map(result.strips, (s) => s.kind)).toEqual(["cooking", "pantry"]);
    expect(result.secondary).toEqual([]);

    const cooking = result.strips[0];
    if (cooking?.kind !== "cooking") throw new Error("expected cooking strip");
    expect(cooking.batches).toHaveLength(2);
    expect(cooking.batches[0]).toMatchObject({
      photo: "photo-r1",
      missingNames: [],
      canQuickCook: true,
    });
    expect(cooking.batches[1]).toMatchObject({
      missingNames: ["Máslo"],
      canQuickCook: false,
    });

    const pantry = result.strips[1];
    if (pantry?.kind !== "pantry") throw new Error("expected pantry strip");
    expect(Arr.map(pantry.items, (i) => i.row.item)).toEqual(["milk"]);
  });

  test("clears due pantry items from Home once added to the current shopping list in a convertible unit", () => {
    const projection = projectAt(12 * DAY)([
      ...dueMilkHistory(),
      op({
        kind: "add",
        item: "milk",
        name: "Mléko",
        amount: 500,
        unit: "ml",
        trip: 2,
        at: 11 * DAY,
      }),
    ]);

    const result = homeDashboard({
      projection,
      membership: "me",
      pendingClosure: false,
      pendingRequests: [],
    });
    expect(result.state).toBe("active");
    if (result.state !== "active") throw new Error("expected active");
    expect(Option.isNone(Arr.findFirst(result.strips, (s) => s.kind === "pantry"))).toBe(true);
  });

  test("prompts plan meals when no uncooked meals remain and nothing is planned", () => {
    const projection = projectAt(12 * DAY)([...dueMilkHistory()]);
    const result = homeDashboard({
      projection,
      membership: "me",
      pendingClosure: false,
      pendingRequests: [],
    });
    expect(result.state).toBe("active");
    if (result.state !== "active") throw new Error("expected active");
    expect(result.heroes).toEqual([{ kind: "plan" }]);
    expect(Arr.map(result.strips, (s) => s.kind)).toEqual(["pantry"]);
  });

  test("promotes two urgent/live CTAs and collapses cooking/pantry into secondary rows", () => {
    const projection = projectAt(12 * DAY)([
      ...dueMilkHistory(),
      recipe("r1", "Boršč", "beet", "Řepa"),
      op({ kind: "plan", recipe: "r1", batch: "b-old", multiplier: 1, trip: 1, at: 5 * DAY }),
      op({ kind: "plan", recipe: "r1", batch: "b-new", multiplier: 1, trip: 2, at: 10 * DAY }),
      op({
        kind: "add",
        item: "bread",
        name: "Chléb",
        amount: 1,
        unit: "ks",
        trip: 2,
        at: 10 * DAY,
      }),
      op({ kind: "join", membership: "partner", trip: 2, at: 10 * DAY + 10 }),
    ]);

    const result = homeDashboard({
      projection,
      membership: "me",
      pendingClosure: false,
      pendingRequests: [],
    });
    expect(result.state).toBe("active");
    if (result.state !== "active") throw new Error("expected active");
    expect(result.heroes).toEqual([
      { kind: "join", remaining: 1, bought: 0 },
      { kind: "kitchen", planned: 1 },
    ]);
    expect(result.strips).toEqual([]);
    expect(Arr.map(result.secondary, (s) => s.kind)).toEqual(["cooking", "pantry"]);
  });

  test("surfaces conflicts, finish shop, and changed kitchen review in exact priority order", () => {
    const buyA = op({
      id: "buy-a",
      kind: "buy",
      item: "bread",
      unit: "ks",
      amount: 1,
      purchase: "p-a",
      membership: "me",
      trip: 0,
      at: 100,
    });
    const buyB = op({
      id: "buy-b",
      kind: "buy",
      item: "bread",
      unit: "ks",
      amount: 1,
      purchase: "p-b",
      membership: "partner",
      trip: 0,
      at: 200,
    });
    const projection = projectAt(250)([
      recipe("r1", "Boršč", "beet", "Řepa"),
      op({ kind: "plan", recipe: "r1", batch: "b1", multiplier: 1, at: 10 }),
      op({
        kind: "check",
        item: "beet",
        name: "Řepa",
        unit: "l",
        amount: 1,
        share: 1,
        expected: 1,
        at: 20,
      }),
      op({ kind: "plan", recipe: "r1", batch: "b1", multiplier: 2, at: 30 }),
      op({ kind: "add", item: "bread", name: "Chléb", amount: 1, unit: "ks", at: 40 }),
      op({ kind: "buy", item: "beet", unit: "l", amount: 1, purchase: "p-beet", at: 50 }),
      buyA,
      buyB,
    ]);

    const result = homeDashboard({
      projection,
      membership: "me",
      pendingClosure: false,
      pendingRequests: [{ id: "r", name: "Marta" }],
    });
    expect(result.state).toBe("active");
    if (result.state !== "active") throw new Error("expected active");
    expect(Arr.map(result.heroes, (h) => h.kind)).toEqual(["conflicts", "requests"]);
    expect(Arr.map(result.secondary, (s) => s.kind)).toEqual(["finish", "review"]);
  });

  test("exhaustive finite policy oracle over all signal combinations", () => {
    // Independent oracle for the finite priority & >=2-actions partition policy.
    type ShopMode = "none" | "shop" | "join" | "finish";
    type KitchenMode = "none" | "kitchen" | "review";
    type OracleSummary =
      | { readonly state: "caughtUp" | "empty" }
      | {
          readonly state: "active";
          readonly heroes: readonly string[];
          readonly strips: readonly string[];
          readonly secondary: readonly string[];
        };
    const oracle = (flags: {
      readonly conflicts: boolean;
      readonly requests: boolean;
      readonly shop: ShopMode;
      readonly kitchen: KitchenMode;
      readonly cooking: boolean;
      readonly planned: boolean;
      readonly pantry: boolean;
    }): OracleSummary => {
      const actions: string[] = [];
      if (flags.conflicts) actions.push("conflicts");
      if (flags.requests) actions.push("requests");
      if (flags.shop === "finish") actions.push("finish");
      if (flags.shop === "join") actions.push("join");
      if (flags.kitchen === "review") actions.push("review");
      if (flags.kitchen === "kitchen") actions.push("kitchen");
      if (flags.shop === "shop") actions.push("shop");
      if (!(flags.cooking || flags.planned)) actions.push("plan");
      const strips: string[] = [];
      if (flags.cooking) strips.push("cooking");
      if (flags.pantry) strips.push("pantry");
      if (actions.length === 0 && strips.length === 0) return { state: "caughtUp" };
      if (actions.length >= 2) {
        return {
          state: "active",
          heroes: actions.slice(0, 2),
          strips: [],
          secondary: [...actions.slice(2), ...strips],
        };
      }
      return {
        state: "active",
        heroes: actions,
        strips,
        secondary: [],
      };
    };

    const baseProjection = projectAt(12 * DAY)([recipe("r1", "Boršč", "beet", "Řepa")]);
    const shopModes: readonly ShopMode[] = ["none", "shop", "join", "finish"];
    const kitchenModes: readonly KitchenMode[] = ["none", "kitchen", "review"];
    const bools = [false, true] as const;

    let checked = 0;
    for (const conflicts of bools) {
      for (const requests of bools) {
        for (const shop of shopModes) {
          for (const kitchen of kitchenModes) {
            for (const cooking of bools) {
              for (const planned of bools) {
                if (kitchen !== "none" && !planned) continue;
                for (const pantry of bools) {
                  checked += 1;
                  const rows =
                    shop === "none"
                      ? []
                      : [
                          {
                            item: "bread",
                            name: "Chléb",
                            unit: "ks",
                            amount: 1,
                            due: shop === "finish" ? 0 : 1,
                            done: shop === "finish",
                            bought: shop === "finish" ? 1 : 0,
                            boughtAmounts: [],
                            purchases: [],
                            usual: [],
                            sizes: [],
                            order: 0,
                          },
                        ];
                  const kitchenList =
                    kitchen === "none"
                      ? []
                      : [
                          {
                            item: "beet",
                            name: "Řepa",
                            unit: "g",
                            amount: 500,
                            current: null,
                            share: 500,
                            proposed: null,
                            reviewed: kitchen === "review",
                            changed: kitchen === "review",
                            toTaste: false,
                          },
                        ];
                  const projection = {
                    ...baseProjection,
                    rows,
                    participants: shop === "join" ? ["partner"] : [],
                    finished: [],
                    conflicts: conflicts
                      ? [
                          {
                            id: "c1",
                            description: "Koupili jste totéž?",
                            choices: ["Jeden nákup", "Oba nákupy"],
                          },
                        ]
                      : [],
                    plan: planned
                      ? [{ batch: "p1", recipe: "r1", name: "Boršč", multiplier: 1, missing: [] }]
                      : [],
                    kitchen: kitchenList,
                    cooking: cooking
                      ? [{ batch: "c1", recipe: "r1", name: "Boršč", multiplier: 1, missing: [] }]
                      : [],
                    restock: pantry
                      ? [
                          {
                            item: "milk",
                            name: "Mléko",
                            unit: "l",
                            amount: 1,
                            due: 1,
                            done: false,
                            bought: 0,
                            usual: [],
                            sizes: [],
                          },
                        ]
                      : [],
                  };
                  const got = homeDashboard({
                    projection,
                    membership: "me",
                    pendingClosure: false,
                    pendingRequests: requests ? [{ id: "req", name: "Marta" }] : [],
                  });
                  const want = oracle({
                    conflicts,
                    requests,
                    shop,
                    kitchen,
                    cooking,
                    planned,
                    pantry,
                  });
                  const summary: OracleSummary =
                    got.state === "active"
                      ? {
                          state: "active",
                          heroes: Arr.map(got.heroes, (h) => h.kind),
                          strips: Arr.map(got.strips, (s) => s.kind),
                          secondary: Arr.map(got.secondary, (s) => s.kind),
                        }
                      : { state: got.state };
                  expect(summary).toEqual(want);
                }
              }
            }
          }
        }
      }
    }
    expect(checked).toBe(256);
    expect(
      homeDashboard({
        projection: projectAt(0)([]),
        membership: "me",
        pendingClosure: false,
        pendingRequests: [],
      }),
    ).toEqual({ state: "empty", pendingClosure: false });
  });
});
