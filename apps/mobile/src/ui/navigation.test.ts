import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { locale, setLocale } from "../locale";
import {
  entryDirection,
  hasRail,
  isDesktop,
  isSectionRoot,
  masterWidth,
  pageMetrics,
  phoneNavLayout,
  phoneTabs,
  sectionEntry,
  sectionFor,
  showsAside,
  tabs,
} from "./navigation";

test("the full rail dictates entry direction even when skipping sections", () => {
  expect(hasRail(699)).toBeFalse();
  expect(hasRail(700)).toBeTrue();
  for (const [i, from] of tabs.entries()) {
    for (const [j, to] of tabs.entries()) {
      expect(entryDirection({ from: from.key, to: to.key })).toBe(Math.sign(j - i));
    }
  }
});

test("nested routes belong to the same section on entry and back", () => {
  expect(sectionFor("/sync")).toBe("/list");
  expect(sectionFor("/")).toBe("/");
  for (const path of ["/members", "/units", "/shopping-settings", "/ai-settings", "/invite"])
    expect(sectionFor(path)).toBe("/household");
  expect(entryDirection({ from: "/recipe", to: "/kitchen" })).toBe(0);
  expect(entryDirection({ from: "/remove", to: "/recipe" })).toBe(-1);
  expect(entryDirection({ from: "/merge", to: "/invite" })).toBe(1);
  expect(entryDirection({ from: "/add", to: "/recipe-edit" })).toBe(-1);
  expect(entryDirection({ from: "/auth/android", to: "/plan" })).toBe(0);
});

test("only a focused, visible destination consumes the transition", () => {
  const change = { from: "/", to: "/household", enabled: true, focused: true, appeared: false };
  expect(sectionEntry(change)).toEqual({ offset: 28, ready: false });
  const visible = { ...change, appeared: true };
  expect(sectionEntry(visible)).toEqual({ offset: 28, ready: true });
  expect(sectionEntry({ ...visible, focused: false })).toEqual({ offset: 0, ready: false });
  expect(sectionEntry({ ...visible, enabled: false })).toEqual({ offset: 0, ready: true });
  expect(sectionEntry({ ...visible, from: "/household", to: "/" })).toEqual({
    offset: -28,
    ready: true,
  });
});

test("phone tabs keep Home in the center and preserve destinations and icons across languages", () => {
  const before = locale();
  try {
    setLocale("cs");
    expect(Arr.map(phoneTabs, ({ key, symbol, label }) => [key, symbol, label()])).toEqual([
      ["/household", "people", "Domácnost"],
      ["/plan", "book", "Kuchařka"],
      ["/", "home", "Domů"],
      ["/list", "cart", "Nákup"],
      ["/restock", "shelves", "Spíž"],
    ]);
    setLocale("uk");
    expect(Arr.map(phoneTabs, (tab) => tab.label())).toEqual([
      "Домівка",
      "Рецепти",
      "Головна",
      "Покупки",
      "Комора",
    ]);
  } finally {
    setLocale(before);
  }
});

test("section roots use custom motion without a second stack animation", () => {
  expect(isSectionRoot("(main)")).toBeTrue();
  for (const name of ["recipe-edit", "kitchen", "merge", "invite"])
    expect(isSectionRoot(name)).toBeFalse();
  expect(
    sectionEntry({ from: "/recipe", to: "/list", enabled: true, focused: true, appeared: true })
      .offset,
  ).toBeGreaterThan(0);
});

test("phone tab transitions follow phone bottom-bar order with Home centered", () => {
  for (const [i, from] of phoneTabs.entries()) {
    for (const [j, to] of phoneTabs.entries()) {
      expect(entryDirection({ from: from.key, to: to.key, rail: false })).toBe(Math.sign(j - i));
    }
  }
  expect(entryDirection({ from: "/plan", to: "/", rail: false })).toBe(1);
  expect(entryDirection({ from: "/household", to: "/", rail: false })).toBe(1);
  expect(entryDirection({ from: "/", to: "/plan", rail: false })).toBe(-1);
  expect(entryDirection({ from: "/list", to: "/", rail: false })).toBe(-1);
  expect(
    sectionEntry({
      from: "/plan",
      to: "/",
      focused: true,
      enabled: true,
      appeared: true,
      rail: false,
    }),
  ).toEqual({ offset: 28, ready: true });
});

test("page metrics adapt spacing across phone, rail and desktop widths", () => {
  expect(pageMetrics(320)).toEqual({ padding: 14, gap: 13, footer: "px-3.5 pt-2 pb-6" });
  expect(pageMetrics(390)).toEqual({ padding: 20, gap: 17, footer: "px-5 pt-3 pb-7" });
  expect(pageMetrics(820)).toEqual({ padding: 28, gap: 22, footer: "px-7 py-3" });
  expect(pageMetrics(1280)).toEqual({ padding: 34, gap: 22, footer: "px-8.5 py-3" });
});

test("phone nav layout keeps a full-width bar with gentle outer insets across phone widths", () => {
  const tokens = Str.split(" ");

  const compact = phoneNavLayout(365);
  expect(compact.compact).toBeTrue();
  expect(tokens(compact.row)).toEqual(
    expect.arrayContaining(["border-t", "bg-white", "px-2", "overflow-visible"]),
  );
  expect(tokens(compact.row)).not.toContain("max-w-112");
  expect(tokens(compact.homeSlot)).toEqual(
    expect.arrayContaining(["w-16.5", "-mt-4", "self-start", "overflow-visible"]),
  );
  expect(tokens(compact.homeSlot)).not.toContain("flex-1");

  const regular = phoneNavLayout(366);
  expect(regular.compact).toBeFalse();
  expect(tokens(regular.row)).toEqual(
    expect.arrayContaining(["border-t", "bg-white", "px-4", "overflow-visible"]),
  );
  expect(tokens(regular.row)).not.toContain("max-w-112");
  expect(tokens(regular.homeSlot)).toEqual(
    expect.arrayContaining(["w-17.5", "-mt-4.5", "self-start", "overflow-visible"]),
  );
  expect(tokens(regular.homeSlot)).not.toContain("flex-1");
});

test("Household uses the whole desktop instead of the shopping aside", () => {
  expect(isDesktop(1049)).toBeFalse();
  for (const [current, shown] of [
    ["/", false],
    ["/household", false],
    ["/list", true],
    ["/plan", true],
  ] as const) {
    expect(showsAside({ width: 1280, current })).toBe(shown);
    expect(showsAside({ width: 820, current })).toBeFalse();
  }
});

test("the household list leaves its detail pane more than half of the room at every rail width", () => {
  expect(masterWidth(1280)).toBe(312);
  for (let width = 700; width <= 1600; width += 1) {
    const rail = isDesktop(width) ? 210 : 194;
    expect(masterWidth(width)).toBeGreaterThanOrEqual(200);
    expect(masterWidth(width)).toBeLessThan((width - rail) / 2);
  }
});
