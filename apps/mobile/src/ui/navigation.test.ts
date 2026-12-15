import { expect, test } from "bun:test";
import { entryDirection, hasRail, sectionFor, tabs } from "./navigation";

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
