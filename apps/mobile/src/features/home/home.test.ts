import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import { locale, setLocale } from "../../locale";
import { project } from "../core";
import { initialState } from "../session/gate";
import {
  directoryOwner,
  retainDirectory,
  shouldFetchDirectory,
  smartLaunchRoute,
  summarizeDirectory,
} from "../session/household-requests";
import { syncView } from "../sync/sync";
import {
  buildHomeDashboard,
  cookingTileMeta,
  heroPresentation,
  itemsCount,
  layoutOrder,
  mealsCount,
  missingIngredientLabel,
  secondaryPresentation,
  smartLaunchTarget,
} from "./home";

describe("mobile home presentation", () => {
  test("names single missing ingredient and uses plural noun for multiple in Czech and Ukrainian", () => {
    const before = locale();
    try {
      setLocale("cs");
      expect(missingIngredientLabel([])).toBe("");
      expect(missingIngredientLabel(["Máslo"])).toBe("Chybí Máslo");
      expect(missingIngredientLabel(["Máslo", "Mléko"])).toBe("Chybí 2 suroviny");
      expect(missingIngredientLabel(["A", "B", "C", "D", "E"])).toBe("Chybí 5 surovin");
      expect(itemsCount(1)).toBe("1 položka");
      expect(itemsCount(3)).toBe("3 položky");
      expect(itemsCount(6)).toBe("6 položek");
      expect(mealsCount(1)).toBe("1 jídlo");
      expect(mealsCount(2)).toBe("2 jídla");
      expect(mealsCount(5)).toBe("5 jídel");

      setLocale("uk");
      expect(missingIngredientLabel(["Масло"])).toBe("Бракує: Масло");
      expect(missingIngredientLabel(["Масло", "Молоко"])).toBe("Бракує: 2 інгр.");
      expect(itemsCount(1)).toBe("1 товар");
      expect(itemsCount(3)).toBe("3 товари");
      expect(itemsCount(6)).toBe("6 товарів");
      expect(mealsCount(1)).toBe("1 страва");
      expect(mealsCount(2)).toBe("2 страви");
      expect(mealsCount(5)).toBe("5 страв");
    } finally {
      setLocale(before);
    }
  });

  test("maps every hero and secondary recommendation to its approved copy, tone, and route", () => {
    const before = locale();
    try {
      setLocale("cs");
      expect(heroPresentation({ kind: "conflicts", count: 2 })).toMatchObject({
        tone: "warn",
        destination: "/sync",
        joinFirst: false,
      });
      expect(heroPresentation({ kind: "requests", count: 1, firstName: "Marta" })).toMatchObject({
        tone: "warm",
        destination: "/household",
        subtitle: "Marta · 1 čeká",
      });
      expect(heroPresentation({ kind: "finish", bought: 4 })).toMatchObject({
        tone: "sage",
        destination: "/finish",
      });
      expect(heroPresentation({ kind: "join", remaining: 5, bought: 3 })).toMatchObject({
        tone: "sage",
        destination: "/list",
        joinFirst: true,
      });
      expect(heroPresentation({ kind: "review", count: 2 })).toMatchObject({
        tone: "warn",
        destination: "/review",
      });
      expect(heroPresentation({ kind: "kitchen", planned: 3 })).toMatchObject({
        tone: "warm",
        destination: "/kitchen",
      });
      expect(heroPresentation({ kind: "shop", remaining: 6, bought: 0 })).toMatchObject({
        tone: "sage",
        destination: "/list",
        title: "Jdeme nakoupit",
      });
      expect(heroPresentation({ kind: "plan" })).toMatchObject({
        tone: "warm",
        destination: "/plan",
      });

      expect(secondaryPresentation({ kind: "cooking", batches: [] })).toMatchObject({
        destination: "/cooking",
        title: "Vaříme",
      });
      expect(secondaryPresentation({ kind: "pantry", items: [] })).toMatchObject({
        destination: "/restock",
        title: "Dochází",
      });
      expect(secondaryPresentation({ kind: "shop", remaining: 4, bought: 0 })).toMatchObject({
        destination: "/list",
      });
    } finally {
      setLocale(before);
    }
  });

  test("reverses priority order on phone for thumb reach and omits desktop secondary top rule when items sit above", () => {
    const heroes = [
      { kind: "conflicts" as const, count: 1 },
      { kind: "requests" as const, count: 1, firstName: "Marta" },
    ];
    const phone = layoutOrder({
      heroes,
      strips: ["cooking", "pantry"],
      secondary: [],
      rail: false,
    });
    expect(Arr.map(phone.heroes, (h) => h.kind)).toEqual(["requests", "conflicts"]);
    expect(phone.strips).toEqual(["pantry", "cooking"]);
    expect(phone.secondaryTopRule).toBe("show");

    const desktop = layoutOrder({
      heroes,
      strips: ["cooking", "pantry"],
      secondary: [],
      rail: true,
    });
    expect(Arr.map(desktop.heroes, (h) => h.kind)).toEqual(["conflicts", "requests"]);
    expect(desktop.strips).toEqual(["cooking", "pantry"]);
    expect(desktop.secondaryTopRule).toBe("omit");

    const desktopTopOnly = layoutOrder({
      heroes: [],
      strips: [],
      secondary: [{ kind: "plan" }],
      rail: true,
    });
    expect(desktopTopOnly.secondaryTopRule).toBe("show");
  });

  test("formats cooking tile meta and builds empty dashboard + smart launch target", () => {
    const before = locale();
    try {
      setLocale("cs");
      expect(
        cookingTileMeta({
          batch: { batch: "b1", recipe: "r1", name: "Boršč", multiplier: 0.5, missing: [] },
          photo: "",
          missingNames: [],
          canQuickCook: true,
        }),
      ).toBe("½×");
      expect(
        cookingTileMeta({
          batch: { batch: "b2", recipe: "r2", name: "Rýže", multiplier: 1, missing: ["butter"] },
          photo: "",
          missingNames: ["Máslo"],
          canQuickCook: false,
        }),
      ).toBe("Chybí Máslo");

      const empty = project([]);
      expect(
        buildHomeDashboard({
          list: empty,
          membership: "me",
          pendingClosure: false,
          pendingRequests: [],
        }),
      ).toEqual({ state: "empty", pendingClosure: false });
      expect(smartLaunchTarget({ projection: empty, membership: "me" })).toBe("home");
    } finally {
      setLocale(before);
    }
  });

  test("directory refresh keeps loaded data while pending, retries after failure, and smart launch skips deep links", () => {
    expect(
      shouldFetchDirectory({ online: false, onHome: true, membership: "m1", loadedFor: "" }),
    ).toBe(false);
    expect(
      shouldFetchDirectory({ online: true, onHome: true, membership: "", loadedFor: "" }),
    ).toBe(false);
    expect(
      shouldFetchDirectory({ online: true, onHome: false, membership: "m1", loadedFor: "" }),
    ).toBe(true);
    expect(
      shouldFetchDirectory({ online: true, onHome: false, membership: "m1", loadedFor: "m1" }),
    ).toBe(false);
    expect(
      shouldFetchDirectory({ online: true, onHome: true, membership: "m1", loadedFor: "m1" }),
    ).toBe(true);

    const firstDirectory = {
      me: "m1",
      members: [
        {
          membership: "m1",
          name: "Filip",
          email: "f@x.cz",
          parent: null,
          root: true,
          removable: false,
        },
      ],
      requests: [{ id: "r1", name: " ", email: "marta@x.cz" }],
      invitations: [],
    };
    const approvedDirectory = { ...firstDirectory, requests: [] };
    const inFlight = retainDirectory({
      previous: firstDirectory,
      next: undefined,
      membership: "m1",
    });
    expect(directoryOwner(undefined)).toBe("");
    expect(directoryOwner(inFlight)).toBe("m1");
    expect(summarizeDirectory({ directory: inFlight, membership: "m1" })).toEqual({
      initials: ["F"],
      requests: [{ id: "r1", name: "marta@x.cz" }],
    });
    const refreshed = retainDirectory({
      previous: firstDirectory,
      next: approvedDirectory,
      membership: "m1",
    });
    expect(summarizeDirectory({ directory: refreshed, membership: "m1" })).toEqual({
      initials: ["F"],
      requests: [],
    });
    expect(
      retainDirectory({ previous: firstDirectory, next: undefined, membership: "m2" }),
    ).toBeUndefined();
    expect(summarizeDirectory({ directory: undefined, membership: "m1" })).toEqual({
      initials: [],
      requests: [],
    });
    expect(
      summarizeDirectory({
        directory: {
          me: "other",
          members: [],
          requests: [{ id: "r1", name: "Marta", email: "m@x.cz" }],
          invitations: [],
        },
        membership: "m1",
      }),
    ).toEqual({ initials: [], requests: [] });

    const shopping = { participants: ["m1"], finished: [] };
    expect(
      smartLaunchRoute({
        path: "/",
        pending: "/restock",
        membership: "m1",
        launched: "",
        projection: shopping,
      }),
    ).toBeNull();
    expect(
      smartLaunchRoute({
        path: "/plan",
        pending: "/",
        membership: "m1",
        launched: "",
        projection: shopping,
      }),
    ).toBeNull();
    expect(
      smartLaunchRoute({
        path: "/",
        pending: "/",
        membership: "m1",
        launched: "",
        projection: shopping,
      }),
    ).toBe("/list");
    expect(
      smartLaunchRoute({
        path: "/",
        pending: "/",
        membership: "m1",
        launched: "m1",
        projection: shopping,
      }),
    ).toBeNull();
  });
});

test("a deferred closure leaves Home on the same dashboard", () => {
  const list = project([]);
  const home = { list, membership: "me", pendingRequests: [] };
  for (const deferredClosure of [false, true]) {
    const client = {
      ...initialState,
      pending: 1,
      deferred: deferredClosure ? 1 : 0,
      deferredClosure,
    };
    const { pendingClosure } = syncView(client)(list);
    expect(buildHomeDashboard({ ...home, pendingClosure })).toEqual({
      state: "empty",
      pendingClosure: deferredClosure,
    });
  }
});
