import { expect, test } from "bun:test";
import { incompatible } from "../src/compatibility";

test("minimums block old Android sync, while update recovery and web remain available", () => {
  const blocked = incompatible({ minSupportedVersionCode: 2, minSupportedJsApiVersion: 3 });
  for (const path of [
    "/api/household",
    "/api/sync/push",
    "/api/sync/pull?cursor=0",
    "/api/photos/id",
    "/api/enrichment?membership=m1",
  ]) {
    for (const native of [1, 2, 3])
      for (const js of [2, 3, 4]) {
        expect(blocked(path, `${native}/${js}`)).toBe(native < 2 || js < 3);
      }
    expect(blocked(path, undefined)).toBe(false);
    expect(blocked(path, "malformed")).toBe(true);
  }
  for (const path of [
    "/",
    "/api/health",
    "/api/mobile/releases/latest",
    "/api/mobile/updates/manifest",
  ])
    expect(blocked(path, "1/1")).toBe(false);
});
