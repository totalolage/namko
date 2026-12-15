import { expect, test } from "bun:test";
import { entryDirection, hasRail, sectionEntry, sectionFor, tabs } from "./navigation";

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
  expect(sectionFor("/sync")).toBe("/household");
  expect(entryDirection({ from: "/recipe", to: "/meals" })).toBe(0);
  expect(entryDirection({ from: "/sync", to: "/batch" })).toBe(-1);
  expect(entryDirection({ from: "/history", to: "/invite" })).toBe(1);
  expect(entryDirection({ from: "/add", to: "/recipe-edit" })).toBe(1);
  expect(entryDirection({ from: "/auth/android", to: "/plan" })).toBe(0);
});

test("only a focused, visible destination consumes the transition", () => {
  const change = { from: "/", to: "/household", enabled: true, focused: true, appeared: false };
  expect(sectionEntry(change)).toEqual({ offset: 56, ready: false });
  const visible = { ...change, appeared: true };
  expect(sectionEntry(visible)).toEqual({ offset: 56, ready: true });
  expect(sectionEntry({ ...visible, focused: false })).toEqual({ offset: 0, ready: false });
  expect(sectionEntry({ ...visible, enabled: false })).toEqual({ offset: 0, ready: true });
  expect(sectionEntry({ ...visible, from: "/household", to: "/" })).toEqual({
    offset: -56,
    ready: true,
  });
});
