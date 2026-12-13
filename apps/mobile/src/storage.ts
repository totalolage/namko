import * as Effect from "effect/Effect";
import { openDatabaseAsync } from "expo-sqlite";
import { type ClientStore, StoreError } from "../../../packages/core/src/client-store";
import { createSqliteStore } from "./storage-sqlite";

/** Android keeps the journal, cursor, session and photo queue in SQLite. */
export const openStore: Effect.Effect<ClientStore, StoreError> = Effect.tryPromise({
  try: () => openDatabaseAsync("namko.db"),
  catch: (cause) => StoreError.make({ cause }),
}).pipe(Effect.flatMap(createSqliteStore), Effect.withSpan("openStore"));
