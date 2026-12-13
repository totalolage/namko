import { expect, mock, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { SecretStore } from "./android-handoff";

interface Options {
  readonly keychainAccessible: string;
}
const calls: Array<{ readonly name: string; readonly args: ReadonlyArray<string | Options> }> = [];
const entries = new Map<string, string>();
// Calls named here fail like an unavailable Keystore.
const failing = new Set<string>();
const answer = <A>(name: string, args: ReadonlyArray<string | Options>, value: () => A) => {
  calls.push({ name, args });
  return failing.has(name)
    ? Promise.reject(new Error("Keystore unavailable"))
    : Promise.resolve(value());
};

// The native module only exists on a device. The adapter's contract is the calls it makes.
mock.module("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: "this-device",
  getItemAsync: (key: string, options: Options) =>
    answer("get", [key, options], () => entries.get(key) ?? null),
  setItemAsync: (key: string, value: string, options: Options) =>
    answer("set", [key, value, options], () => {
      entries.set(key, value);
    }),
  deleteItemAsync: (key: string, options: Options) =>
    answer("delete", [key, options], () => {
      entries.delete(key);
    }),
}));

const { secureStoreLayer } = await import("./android-secure-store");

const run = <A, E>(effect: Effect.Effect<A, E, SecretStore>) =>
  effect.pipe(Effect.provide(secureStoreLayer), Effect.result, Effect.runPromise);

test("SecureStore keeps secrets on this device and maps missing entries to None", async () => {
  const program = Effect.gen(function* () {
    const store = yield* SecretStore;
    const before = yield* store.get("namko.android.session");
    yield* store.set({ key: "namko.android.session", value: "token" });
    const during = yield* store.get("namko.android.session");
    yield* store.remove("namko.android.session");
    const after = yield* store.get("namko.android.session");
    return [before, during, after];
  });
  expect(await run(program)).toEqual(
    Result.succeed([Option.none(), Option.some("token"), Option.none()]),
  );
  const options = { keychainAccessible: "this-device" };
  expect(calls).toEqual([
    { name: "get", args: ["namko.android.session", options] },
    { name: "set", args: ["namko.android.session", "token", options] },
    { name: "get", args: ["namko.android.session", options] },
    { name: "delete", args: ["namko.android.session", options] },
    { name: "get", args: ["namko.android.session", options] },
  ]);
});

test("a native failure is a typed SecretStoreError", async () => {
  failing.add("get");
  const result = await run(
    Effect.gen(function* () {
      const store = yield* SecretStore;
      return yield* store.get("k");
    }),
  );
  failing.delete("get");
  expect(Result.isFailure(result) && result.failure._tag).toBe("SecretStoreError");
});
