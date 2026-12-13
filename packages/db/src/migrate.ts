import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { databaseUrl } from "./client";

class MigrationFailed extends Schema.TaggedError<
  MigrationFailed,
  { readonly brand: unique symbol }
>()("MigrationFailed", {}) {}
export const migrateHousehold = Effect.gen(function* () {
  const connection = yield* databaseUrl;
  const db = yield* Effect.acquireRelease(
    Effect.try({
      try: () => drizzle({ connection: Redacted.value(connection) }),
      catch: () => MigrationFailed.make({}),
    }),
    (database) => Effect.promise(() => database.$client.end()),
  );
  const result = yield* Effect.tryPromise({
    try: () => migrate(db, { migrationsFolder: "./drizzle" }),
    catch: () => MigrationFailed.make({}),
  });
  if (result !== undefined) return yield* MigrationFailed.make({});
}).pipe(Effect.scoped);
