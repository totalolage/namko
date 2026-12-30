import { afterEach, describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import { setLocale } from "../../locale";
import type { Availability } from "../session/availability";
import type { Directory } from "./api";
import { householdSpokes, requestBanner, requestDestination } from "./hub";

afterEach(() => setLocale("cs"));

const person = (membership: string): Directory["members"][number] => ({
  membership,
  email: `${membership}@x.cz`,
  name: membership,
  parent: null,
  root: false,
  removable: false,
});

// Effect's makeBy always returns at least one element.
const times = <A>(length: number, make: (index: number) => A) =>
  Array.from({ length }, (_, index) => make(index));

const directory = (counts: {
  readonly members: number;
  readonly invitations: number;
  readonly requests: number;
}): Directory => ({
  me: "0",
  members: times(counts.members, (i) => person(String(i))),
  invitations: times(counts.invitations, (i) => ({ email: `i${i}@x.cz`, inviter: "0" })),
  requests: times(counts.requests, (i) => ({ id: `r${i}`, email: `r${i}@x.cz`, name: "" })),
});

const ai = {
  settings: {
    enabled: true,
    geminiFallback: false,
    monthlyCapMicrousd: 5_000_000,
    locales: ["cs", "uk"],
  },
  month: "2026-12",
  spentMicrousd: 420_000,
};

const base = {
  directory: directory({ members: 3, invitations: 1, requests: 1 }),
  directoryState: "ready",
  suggestions: [],
  settings: { activeIdleMinutes: 60, doneIdleMinutes: 20, routeGapMinutes: 40 },
  ai,
  aiState: "ready",
} satisfies Parameters<typeof householdSpokes>[0];

const spokes = (change: Partial<Parameters<typeof householdSpokes>[0]> = {}) => {
  const [members, units, shopping, assistant] = householdSpokes({ ...base, ...change });
  return { members, units, shopping, ai: assistant };
};

const marta = { id: "r1", name: "Marta Nováková" };
const alex = { id: "r2", name: "Alex" };

describe("household hub", () => {
  test("each spoke opens its screen with a one-line state", () => {
    const pairs = [
      { from: "ks", to: "kus" },
      { from: "bal", to: "balení" },
    ];
    expect(
      Arr.map(householdSpokes({ ...base, suggestions: pairs }), (s) => [
        s.route,
        s.title,
        s.detail,
        s.tone,
        s.badge,
      ]),
    ).toEqual([
      ["/members", "Členové a pozvánky", "3 členové · 1 pozvánka", "muted", "1 žádost"],
      ["/units", "Jednotky a převody", "2 návrhy k propojení", "leaf", ""],
      ["/shopping-settings", "Automatické nákupy", "Pauzy 60 / 20 / 40 min", "muted", ""],
      ["/ai-settings", "AI ilustrace a překlady", "Zapnuto · $0.42 / $5.00", "muted", ""],
    ]);
    setLocale("uk");
    expect(Arr.map(householdSpokes({ ...base, suggestions: pairs }), (s) => s.detail)).toEqual([
      "3 учасники · 1 запрошення",
      "2 пропозиції зв’язків",
      "Паузи 60 / 20 / 40 хв",
      "Увімкнено · $0.42 / $5.00",
    ]);
  });

  test("counts use the plural each language needs", () => {
    const detail = (members: number, invitations: number, requests: number) => {
      const { members: spoke } = spokes({
        directory: directory({ members, invitations, requests }),
      });
      return [spoke?.detail, spoke?.badge];
    };
    expect(detail(1, 0, 0)).toEqual(["1 člen · 0 pozvánek", ""]);
    expect(detail(5, 2, 3)).toEqual(["5 členů · 2 pozvánky", "3 žádosti"]);
    expect(detail(2, 5, 5)).toEqual(["2 členové · 5 pozvánek", "5 žádostí"]);
    setLocale("uk");
    expect(detail(1, 0, 1)).toEqual(["1 учасник · 0 запрошень", "1 запит"]);
    expect(detail(5, 2, 2)).toEqual(["5 учасників · 2 запрошення", "2 запити"]);
    expect(detail(11, 21, 12)).toEqual(["11 учасників · 21 запрошення", "12 запитів"]);
    expect(detail(22, 12, 5)).toEqual(["22 учасники · 12 запрошень", "5 запитів"]);
  });

  test("without a connection only members and AI ask for one, even with retained data", () => {
    for (const state of ["stale", "unavailable"] satisfies Availability[]) {
      const offline = spokes({ directoryState: state, aiState: state });
      expect(offline.members).toMatchObject({
        detail: "Vyžaduje připojení",
        tone: "offline",
        badge: "",
      });
      expect(offline.ai).toMatchObject({ detail: "Vyžaduje připojení", tone: "offline" });
      expect(offline.units).toMatchObject({ detail: "Názvy, zkratky a balení", tone: "muted" });
      expect(offline.shopping?.detail).toBe("Pauzy 60 / 20 / 40 min");
    }
    const loading = spokes({
      directory: undefined,
      directoryState: "loading",
      ai: undefined,
      aiState: "loading",
    });
    expect(loading.members).toMatchObject({ detail: "Načítáme…", tone: "muted", badge: "" });
    expect(loading.ai).toMatchObject({ detail: "Načítáme…", tone: "muted" });
  });

  test("pauses keep decimals and paused AI hides its budget", () => {
    const { shopping, ai: paused } = spokes({
      settings: { activeIdleMinutes: 45, doneIdleMinutes: 2.5, routeGapMinutes: 7 },
      ai: { ...ai, settings: { ...ai.settings, enabled: false } },
    });
    expect(shopping?.detail).toBe("Pauzy 45 / 2,5 / 7 min");
    expect(paused?.detail).toBe("Pozastaveno");
  });

  test("one request opens directly and several open the members list", () => {
    expect(requestDestination([])).toBe("/members");
    expect(requestDestination([marta])).toEqual({
      pathname: "/request",
      params: { request: "r1" },
    });
    expect(requestDestination([marta, alex])).toBe("/members");
  });

  test("the banner names who is waiting and only appears while a decision is possible", () => {
    expect(requestBanner({ requests: [marta], state: "ready" })).toEqual({
      title: "Nová žádost o přístup",
      detail: "Marta Nováková čeká na schválení",
      destination: { pathname: "/request", params: { request: "r1" } },
    });
    expect(requestBanner({ requests: [marta, alex], state: "ready" })).toEqual({
      title: "Nové žádosti o přístup",
      detail: "Marta Nováková a další (2)",
      destination: "/members",
    });
    expect(requestBanner({ requests: [], state: "ready" })).toBeUndefined();
    expect(requestBanner({ requests: [marta], state: "stale" })).toBeUndefined();
    setLocale("uk");
    expect(requestBanner({ requests: [alex], state: "ready" })?.detail).toBe(
      "Alex очікує на схвалення",
    );
  });
});
