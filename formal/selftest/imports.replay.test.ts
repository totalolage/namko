import { expect, test } from "bun:test";
import { projectPurchases } from "../../packages/core/src/purchases";

test("the formal runner can import the shopping projection", () => {
  expect(projectPurchases([]).closed).toBe(false);
});
