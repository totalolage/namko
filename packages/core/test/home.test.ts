import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import { homeDashboard, smartLaunchTarget } from "../src/home";
import { projectAt } from "../src/list";
import type { Intent, Operation } from "../src/operations";

const MINUTE = 60_000;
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
  op({ kind: "add", item: "milk", name: "Mléko", amount: 2, unit: "l", at: DAY }),
  op({ kind: "buy", item: "milk", amount: 2, unit: "l", purchase: "b1", at: DAY + 10 }),
  op({ kind: "add", item: "milk", name: "Mléko", amount: 2, unit: "l", at: 5 * DAY }),
  op({ kind: "buy", item: "milk", amount: 2, unit: "l", purchase: "b2", at: 5 * DAY + 10 }),
];

describe("smartLaunchTarget", () => {
  test("opens shopping list only when this member ticked in the active session and items remain", () => {
    const now = 10 * DAY;
    const idle = projectAt(now)([
      op({ kind: "add", item: "milk", name: "Mléko", amount: 1, unit: "l", at: now - 5 * MINUTE }),
    ]);
    expect(smartLaunchTarget({ projection: idle, membership: "me" })).toBe("home");
    expect(smartLaunchTarget({ projection: idle, membership: "" })).toBe("home");

    const otherShopping = projectAt(now)([
      op({ kind: "add", item: "milk", name: "Mléko", amount: 2, unit: "l", at: now - 10 * MINUTE }),
      op({
        kind: "buy",
        item: "milk",
        amount: 1,
        unit: "l",
        purchase: "p-partner",
        membership: "partner",
        at: now - 5 * MINUTE,
      }),
    ]);
    expect(smartLaunchTarget({ projection: otherShopping, membership: "me" })).toBe("home");
    expect(smartLaunchTarget({ projection: otherShopping, membership: "partner" })).toBe("list");

    const allBought = projectAt(now)([
      op({ kind: "add", item: "milk", name: "Mléko", amount: 1, unit: "l", at: now - 10 * MINUTE }),
      op({
        kind: "buy",
        item: "milk",
        amount: 1,
        unit: "l",
        purchase: "p-done",
        membership: "me",
        at: now - 5 * MINUTE,
      }),
    ]);
    expect(smartLaunchTarget({ projection: allBought, membership: "me" })).toBe("home");

    const expired = projectAt(now + 90 * MINUTE)([
      op({ kind: "add", item: "milk", name: "Mléko", amount: 2, unit: "l", at: now - 10 * MINUTE }),
      op({
        kind: "buy",
        item: "milk",
        amount: 1,
        unit: "l",
        purchase: "p-old",
        membership: "me",
        at: now - 5 * MINUTE,
      }),
    ]);
    expect(smartLaunchTarget({ projection: expired, membership: "me" })).toBe("home");
  });
});

describe("homeDashboard", () => {
  test("returns empty onboarding state for a brand-new household", () => {
    const projection = projectAt(250)([]);
    expect(
      homeDashboard({
        projection,
        membership: "me",
        pendingRequests: [],
      }),
    ).toEqual({ state: "empty" });
  });

  test("surfaces pending access requests even on an otherwise empty household", () => {
    const projection = projectAt(250)([]);
    const result = homeDashboard({
      projection,
      membership: "me",
      pendingRequests: [{ id: "req-1", name: "Marta" }],
    });
    expect(result.state).toBe("active");
    if (result.state !== "active") throw new Error("expected active");
    expect(result.heroes[0]).toEqual({ kind: "requests", count: 1, firstName: "Marta" });
  });

  test("returns caughtUp when recipes exist and nothing needs attention", () => {
    const projection = projectAt(250)([recipe("r1", "Boršč", "milk", "Mléko")]);
    expect(
      homeDashboard({
        projection,
        membership: "me",
        pendingRequests: [],
      }),
    ).toEqual({ state: "caughtUp" });
  });

  test("prioritizes shopping ahead of pantry strip", () => {
    const projection = projectAt(12 * DAY)([
      ...dueMilkHistory(),
      op({ kind: "add", item: "bread", name: "Chléb", amount: 1, unit: "ks", at: 12 * DAY - 1000 }),
    ]);
    const result = homeDashboard({
      projection,
      membership: "me",
      pendingRequests: [],
    });
    expect(result.state).toBe("active");
    if (result.state !== "active") throw new Error("expected active");
    expect(result.heroes).toEqual([{ kind: "shop", remaining: 1, bought: 0 }]);
    expect(Arr.map(result.strips, (s) => s.kind)).toEqual(["pantry"]);
  });

  test("clears due pantry items from Home once added to the current shopping list in a convertible unit", () => {
    const projection = projectAt(12 * DAY)([
      ...dueMilkHistory(),
      op({ kind: "add", item: "milk", name: "Mléko", amount: 500, unit: "ml", at: 12 * DAY }),
    ]);
    const result = homeDashboard({
      projection,
      membership: "me",
      pendingRequests: [],
    });
    expect(result.state).toBe("active");
    if (result.state !== "active") throw new Error("expected active");
    expect(result.heroes).toEqual([{ kind: "shop", remaining: 1, bought: 0 }]);
    expect(result.strips).toEqual([]);
  });

  test("promotes two urgent CTAs and collapses shopping and pantry into secondary rows", () => {
    const now = 12 * DAY;
    const projection = projectAt(now)([
      ...dueMilkHistory(),
      op({ kind: "add", item: "bread", name: "Chléb", amount: 1, unit: "ks", at: now - 10_000 }),
      op({
        id: "b-me",
        kind: "buy",
        item: "bread",
        amount: 1,
        unit: "ks",
        purchase: "p-me",
        membership: "me",
        at: now - 5_000,
        seen: [],
      }),
      op({
        id: "b-other",
        kind: "buy",
        item: "bread",
        amount: 1,
        unit: "ks",
        purchase: "p-other",
        membership: "partner",
        at: now - 4_000,
        seen: [],
      }),
      op({ kind: "add", item: "eggs", name: "Vejce", amount: 6, unit: "ks", at: now - 2_000 }),
    ]);
    const result = homeDashboard({
      projection,
      membership: "me",
      pendingRequests: [{ id: "req-1", name: "Olena" }],
    });
    expect(result.state).toBe("active");
    if (result.state !== "active") throw new Error("expected active");
    expect(result.heroes).toEqual([
      { kind: "conflicts", count: 1 },
      { kind: "requests", count: 1, firstName: "Olena" },
    ]);
    expect(result.strips).toEqual([]);
    expect(Arr.map(result.secondary, (s) => s.kind)).toEqual(["shop", "pantry"]);
  });

  test("exhaustive finite policy oracle over all signal combinations", () => {
    const bools = [false, true] as const;
    const emptyProjection = projectAt(100)([]);
    for (const hasConflicts of bools) {
      for (const hasRequests of bools) {
        for (const hasShop of bools) {
          for (const hasPantry of bools) {
            const projection = {
              ...emptyProjection,
              recipes: [{ recipe: "r1", name: "R", photo: "", base: "", ingredients: [] }],
              conflicts: hasConflicts
                ? [{ id: "c1", description: "Conflict", choices: ["A", "B"] }]
                : [],
              rows: hasShop
                ? [
                    {
                      item: "milk",
                      name: "Mléko",
                      unit: "l",
                      amount: 1,
                      due: 1,
                      done: false,
                      usual: [],
                      sizes: [],
                    },
                  ]
                : [],
              restock: hasPantry
                ? [
                    {
                      item: "eggs",
                      name: "Vejce",
                      unit: "ks",
                      amount: 6,
                      due: 6,
                      done: false,
                      usual: [],
                      sizes: [],
                    },
                  ]
                : [],
            };
            const result = homeDashboard({
              projection,
              membership: "me",
              pendingRequests: hasRequests ? [{ id: "r1", name: "Ana" }] : [],
            });
            const actions: ("conflicts" | "requests" | "shop")[] = [];
            if (hasConflicts) actions.push("conflicts");
            if (hasRequests) actions.push("requests");
            if (hasShop) actions.push("shop");
            const strips: "pantry"[] = hasPantry ? ["pantry"] : [];
            const actual =
              result.state === "active"
                ? {
                    state: "active" as const,
                    heroes: Arr.map(result.heroes, (h) => h.kind),
                    strips: Arr.map(result.strips, (s) => s.kind),
                    secondary: Arr.map(result.secondary, (s) => s.kind),
                  }
                : { state: result.state };
            const expected =
              actions.length === 0 && strips.length === 0
                ? { state: "caughtUp" as const }
                : actions.length >= 2
                  ? {
                      state: "active" as const,
                      heroes: actions.slice(0, 2),
                      strips: [],
                      secondary: [...actions.slice(2), ...strips],
                    }
                  : {
                      state: "active" as const,
                      heroes: actions,
                      strips,
                      secondary: [],
                    };
            expect(actual).toEqual(expected);
          }
        }
      }
    }
  });
});
