import { expect, test } from "bun:test";
import { anchorOffset } from "./anchor";

test("anchors the last unchecked row to the bottom and never scrolls above the top", () => {
  expect(anchorOffset({ todo: 1200, viewport: 700 })).toBe(500);
  expect(anchorOffset({ todo: 300, viewport: 700 })).toBe(0);
});
