import { expect, test } from "bun:test";
import { destination } from "./destination";

test("return to the requested section without forwarding callback or private parameters", () => {
  const origin = "https://namko.f8y.dev";
  expect(destination({ url: `${origin}/app/plan?draft=test`, origin })).toBe("/plan");
  expect(destination({ url: `${origin}/app/list`, origin })).toBe("/list");
  expect(destination({ url: "namko://app/household", origin })).toBe("/household");
  expect(destination({ url: "/app/restock", origin })).toBe("/restock");
  expect(destination({ url: `${origin}/app/auth/android?code=test`, origin })).toBe("/");
  expect(destination({ url: "https://elsewhere.invalid/app/add", origin })).toBe("/");
  expect(destination({ url: "/app/item?name=Milk", origin })).toBe("/");
});
