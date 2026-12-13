import { expect, test } from "bun:test";
import { fallbackUuid, freshId } from "./ids";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

test("fresh ids are v4 UUIDs with and without Web Crypto", () => {
  expect(freshId()).toMatch(uuid);
  expect(freshId()).not.toBe(freshId());
  let n = -7;
  expect(fallbackUuid(() => n++ * 977)).toMatch(uuid);
  const crypto = globalThis.crypto;
  Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true });
  const ids = [freshId(), freshId()];
  Object.defineProperty(globalThis, "crypto", { value: crypto, configurable: true });
  expect(ids[0]).toMatch(uuid);
  expect(ids[0]).not.toBe(ids[1]);
});
