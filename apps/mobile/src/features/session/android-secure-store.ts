import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SecureStore from "expo-secure-store";
import { SecretStore, SecretStoreError } from "./android-handoff";

// Entries stay on this device: no backup or migration to another phone.
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

const call = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: () => SecretStoreError.make() });

/** SecureStore, encrypted with an Android Keystore key. */
export const secureStoreLayer = Layer.succeed(SecretStore)({
  get: Effect.fn("SecretStore.get")(function* (key: string) {
    const value = yield* call(() => SecureStore.getItemAsync(key, options));
    return Option.fromNullishOr(value);
  }),
  set: Effect.fn("SecretStore.set")(function* (entry: {
    readonly key: string;
    readonly value: string;
  }) {
    yield* call(() => SecureStore.setItemAsync(entry.key, entry.value, options));
  }),
  remove: Effect.fn("SecretStore.remove")(function* (key: string) {
    yield* call(() => SecureStore.deleteItemAsync(key, options));
  }),
});
