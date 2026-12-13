import type * as Effect from "effect/Effect";
import { openIndexedDbStore } from "../../../packages/core/src/client-indexeddb";
import type { ClientStore, StoreError } from "../../../packages/core/src/client-store";

/** The Expo web build is the installed PWA, so it uses the PWA's own IndexedDB database. */
export const openStore: Effect.Effect<ClientStore, StoreError> = openIndexedDbStore({
  name: "namko-pwa",
});
