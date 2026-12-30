import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import { locale, setLocale } from "../../locale";
import { project } from "../core";
import { household } from "../operations-fixture";
import {
  directoryOwner,
  directoryScreen,
  directoryView,
  pendingRequests,
  retainDirectory,
  shouldFetchDirectory,
  smartLaunchRoute,
} from "../session/household-requests";
import {
  buildHomeDashboard,
  heroPresentation,
  itemsCount,
  layoutOrder,
  secondaryPresentation,
  smartLaunchTarget,
} from "./home";

const marta = { id: "r1", name: "Marta" };

describe("mobile home presentation", () => {
  test("uses the correct item plural in Czech and Ukrainian", () => {
    const before = locale();
    try {
      setLocale("cs");
      expect(itemsCount(1)).toBe("1 položka");
      expect(itemsCount(3)).toBe("3 položky");
      expect(itemsCount(6)).toBe("6 položek");

      setLocale("uk");
      expect(itemsCount(1)).toBe("1 товар");
      expect(itemsCount(3)).toBe("3 товари");
      expect(itemsCount(6)).toBe("6 товарів");
    } finally {
      setLocale(before);
    }
  });

  test("maps every hero and secondary recommendation to its approved copy, tone, and route", () => {
    const before = locale();
    try {
      setLocale("cs");
      expect(
        heroPresentation({ rec: { kind: "conflicts", count: 2 }, requests: [] }),
      ).toMatchObject({
        tone: "warn",
        destination: "/sync",
      });
      expect(
        heroPresentation({
          rec: { kind: "requests", count: 1, firstName: "Marta" },
          requests: [marta],
        }),
      ).toMatchObject({
        tone: "warm",
        destination: { pathname: "/request", params: { request: "r1" } },
        subtitle: "Marta · 1 čeká",
      });
      const several = {
        rec: { kind: "requests" as const, count: 2, firstName: "Marta" },
        requests: [marta, { id: "r2", name: "Alex" }],
      };
      expect(heroPresentation(several)).toMatchObject({
        destination: "/members",
        subtitle: "Marta a další (2)",
      });
      expect(secondaryPresentation(several).destination).toBe("/members");
      expect(
        heroPresentation({ rec: { kind: "shop", remaining: 6, bought: 0 }, requests: [] }),
      ).toMatchObject({
        tone: "sage",
        destination: "/list",
        title: "Jdeme nakoupit",
      });
      expect(
        secondaryPresentation({ rec: { kind: "pantry", items: [] }, requests: [] }),
      ).toMatchObject({
        destination: "/restock",
        title: "Dochází",
      });
      expect(
        secondaryPresentation({ rec: { kind: "shop", remaining: 4, bought: 0 }, requests: [] }),
      ).toMatchObject({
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
      strips: [{ kind: "pantry", items: [] }],
      secondary: [],
      rail: false,
    });
    expect(Arr.map(phone.heroes, (h) => h.kind)).toEqual(["requests", "conflicts"]);
    expect(phone.strips).toEqual([{ kind: "pantry", items: [] }]);
    expect(phone.secondaryTopRule).toBe("show");

    const desktop = layoutOrder({
      heroes,
      strips: [{ kind: "pantry", items: [] }],
      secondary: [],
      rail: true,
    });
    expect(Arr.map(desktop.heroes, (h) => h.kind)).toEqual(["conflicts", "requests"]);
    expect(desktop.strips).toEqual([{ kind: "pantry", items: [] }]);
    expect(desktop.secondaryTopRule).toBe("omit");

    const desktopTopOnly = layoutOrder({
      heroes: [],
      strips: [],
      secondary: [{ kind: "pantry", items: [] }],
      rail: true,
    });
    expect(desktopTopOnly.secondaryTopRule).toBe("show");
  });

  test("an empty household starts at Home", () => {
    const empty = project([]);
    expect(buildHomeDashboard({ list: empty, membership: "me", pendingRequests: [] })).toEqual({
      state: "empty",
    });
    expect(smartLaunchTarget({ projection: empty, membership: "me" })).toBe("home");
  });

  test("directory refresh keeps loaded data while pending, retries after failure, and smart launch skips deep links", () => {
    expect(
      shouldFetchDirectory({ online: false, screen: "/", membership: "m1", loadedFor: "" }),
    ).toBe(false);
    expect(shouldFetchDirectory({ online: true, screen: "/", membership: "", loadedFor: "" })).toBe(
      false,
    );
    expect(
      shouldFetchDirectory({ online: true, screen: "", membership: "m1", loadedFor: "" }),
    ).toBe(true);
    expect(
      shouldFetchDirectory({ online: true, screen: "", membership: "m1", loadedFor: "m1" }),
    ).toBe(false);
    expect(
      shouldFetchDirectory({ online: true, screen: "/", membership: "m1", loadedFor: "m1" }),
    ).toBe(true);

    // Returning from an invitation, a decision or a removal lands on one of these and reloads it.
    expect(Arr.map(["/", "/household", "/members"], directoryScreen)).toEqual([
      "/",
      "/household",
      "/members",
    ]);
    expect(Arr.map(["/invite", "/request", "/remove", "/list"], directoryScreen)).toEqual([
      "",
      "",
      "",
      "",
    ]);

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
    expect(pendingRequests(inFlight)).toEqual([{ id: "r1", name: "marta@x.cz" }]);
    const refreshed = retainDirectory({
      previous: firstDirectory,
      next: approvedDirectory,
      membership: "m1",
    });
    expect(pendingRequests(refreshed)).toEqual([]);
    expect(
      directoryView({ directory: firstDirectory, offline: false, status: "pending" }),
    ).toMatchObject({ state: "ready", pending: true, requests: [{ id: "r1" }] });
    expect(directoryView({ directory: undefined, offline: true, status: "idle" })).toMatchObject({
      state: "unavailable",
      pending: false,
      requests: [],
    });
    expect(
      retainDirectory({ previous: firstDirectory, next: undefined, membership: "m2" }),
    ).toBeUndefined();
    expect(
      retainDirectory({ previous: undefined, next: firstDirectory, membership: "m2" }),
    ).toBeUndefined();
    expect(pendingRequests(undefined)).toEqual([]);

    const home = household();
    home.send("m1", { kind: "add", item: "a", amount: 2, unit: "ks", name: "A" });
    home.send("m1", { kind: "buy", item: "a", amount: 1, unit: "ks", purchase: "p" });
    const shopping = home.list();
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
