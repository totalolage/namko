import { PgClient } from "@effect/sql-pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { PgliteDatabase } from "drizzle-orm/pglite";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as schema from "./schema";

export const databaseUrl = Config.Redacted("DATABASE_URL");
export const database = PgClient.layerConfig({ url: databaseUrl, prepare: Config.succeed(false) });

export const checkDatabase = Effect.fn("checkDatabase")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`SELECT email FROM household_seed LIMIT 0`;
});

/** Notification channel that prompts clients to pull. */
export const syncChannel = "namko_sync";

/** Notification channel that prompts clients to refresh AI enrichment data. */
export const enrichmentChannel = "namko_enrichment";

/** PostgreSQL notification payloads for a channel. The stream ends if the listener fails. */
export class Notifications extends Context.Service<
  Notifications,
  { readonly listen: (channel: string) => Stream.Stream<string> }
>()("@namko/db/client/Notifications") {}

export const pgNotifications = Layer.effect(
  Notifications,
  Effect.gen(function* () {
    const client = yield* PgClient.PgClient;
    return {
      listen: (channel: string) =>
        client.listen(channel).pipe(
          Effect.map((queue) => Stream.fromQueue(queue).pipe(Stream.map((n) => n.payload))),
          Stream.unwrap,
          Stream.catch(() => Stream.empty),
        ),
    };
  }),
);

/** Drizzle database and tables handed to the Better Auth adapter. */
export class AuthDatabase extends Context.Service<
  AuthDatabase,
  { readonly db: NodePgDatabase | PgliteDatabase; readonly schema: typeof authTables }
>()("@namko/db/client/AuthDatabase") {}

export const authTables = {
  user: schema.user,
  session: schema.session,
  account: schema.account,
  verification: schema.verification,
};

export const pgAuthDatabase = Layer.effect(
  AuthDatabase,
  Effect.gen(function* () {
    const url = yield* databaseUrl;
    return yield* Effect.acquireRelease(
      Effect.sync(() => {
        const connection = Redacted.value(url);
        return drizzle(connection);
      }),
      (db) => Effect.promise(() => db.$client.end()),
    ).pipe(Effect.map((db) => ({ db, schema: authTables })));
  }),
);
