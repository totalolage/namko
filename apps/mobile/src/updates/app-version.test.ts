import { expect, test } from "bun:test";
import { requiredUpdate as evaluate, type UpgradeRequired } from "./app-version";

const requiredUpdate = (
  build: string | null,
  jsApiVersion: number,
  floors: Parameters<typeof evaluate>[0]["floors"],
  previous?: UpgradeRequired,
) => evaluate({ build, jsApiVersion, floors, previous });
test("native upgrades take precedence for every combination below, at or above the minimums", () => {
  const floors = { minSupportedVersionCode: 10, minSupportedJsApiVersion: 2 };
  for (const build of [9, 10, 11]) {
    for (const js of [1, 2, 3]) {
      const expected = build === 9 ? "native" : js === 1 ? "js" : undefined;
      expect(requiredUpdate(String(build), js, floors)?.reason).toBe(expected);
    }
  }
});
test("out-of-order responses cannot lower either minimum or replace a native requirement", () => {
  const js = requiredUpdate("10", 1, { minSupportedVersionCode: 9, minSupportedJsApiVersion: 3 });
  const native = requiredUpdate(
    "10",
    1,
    { minSupportedVersionCode: 11, minSupportedJsApiVersion: 1 },
    js,
  );
  expect(
    requiredUpdate(null, 1, { minSupportedVersionCode: 9, minSupportedJsApiVersion: 2 }, native),
  ).toEqual({
    _tag: "UpgradeRequired",
    reason: "native",
    minSupportedVersionCode: 11,
    minSupportedJsApiVersion: 3,
  });
});

test("an unreadable build does not imply a native upgrade", () => {
  const floors = { minSupportedVersionCode: 10, minSupportedJsApiVersion: 2 };
  expect(requiredUpdate(null, 2, floors)).toBeUndefined();
  expect(requiredUpdate(null, 1, floors)?.reason).toBe("js");
});
