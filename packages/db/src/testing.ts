import { PgClient } from "@effect/sql-pg";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlConnection from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import { AuthDatabase, authTables, Notifications, syncChannel } from "./client";

const migrationsFolder = `${import.meta.dir}/../drizzle`;

const failure = (cause: unknown) =>
  SqlError.SqlError.make({ reason: SqlError.UnknownError.make({ cause, operation: "execute" }) });

const connectionFor = (client: PGlite): SqlConnection.Connection => {
  const rows = (sql: string, params: ReadonlyArray<unknown>) =>
    Effect.tryPromise({
      try: () => client.query<object>(sql, [...params]),
      catch: failure,
    }).pipe(Effect.map((result) => result.rows));
  const values = (sql: string, params: ReadonlyArray<unknown>) =>
    Effect.tryPromise({
      try: () => client.query<Array<unknown>>(sql, [...params], { rowMode: "array" }),
      catch: failure,
    }).pipe(Effect.map((result) => result.rows));
  const execute: SqlConnection.Connection["execute"] = (sql, params, transform) =>
    transform === undefined ? rows(sql, params) : Effect.map(rows(sql, params), transform);
  return {
    execute,
    executeRaw: rows,
    executeStream: (sql, params, transform) =>
      Stream.fromIterableEffect(execute(sql, params, transform)),
    executeValues: values,
    executeValuesUnprepared: values,
    executeUnprepared: execute,
  };
};

/**
 * In-memory PostgreSQL with production migrations, exposed through the same
 * services as the server's PostgreSQL layers. One connection, so transactions serialize.
 */
export const pgliteLayer = Layer.effectContext(
  Effect.gen(function* () {
    const client = yield* Effect.acquireRelease(
      Effect.promise(() => PGlite.create()),
      (db) => Effect.promise(() => db.close()),
    );
    const auth = drizzle({ client });
    yield* Effect.promise(() => migrate(auth, { migrationsFolder }));
    const acquirers = SqlClient.makeSqliteAcquirers({
      connection: Effect.succeed(connectionFor(client)),
      semaphore: yield* Semaphore.make(1),
    });
    const sql = yield* SqlClient.make({
      ...acquirers,
      driver: "pglite",
      compiler: PgClient.makeCompiler(),
      spanAttributes: [["db.system.name", "postgresql"]],
    });
    // PGlite runs LISTEN on its only connection, so register before any transaction can hold it.
    const hub = yield* PubSub.unbounded<{ readonly channel: string; readonly payload: string }>();
    yield* Effect.acquireRelease(
      Effect.promise(() =>
        client.listen(syncChannel, (payload) =>
          PubSub.publishUnsafe(hub, { channel: syncChannel, payload }),
        ),
      ),
      (unsubscribe) => Effect.promise(() => unsubscribe()),
    );
    const listen = (channel: string) =>
      Stream.fromPubSub(hub).pipe(
        Stream.filter((message) => message.channel === channel),
        Stream.map((message) => message.payload),
      );
    return Context.make(SqlClient.SqlClient, sql).pipe(
      Context.add(Notifications, { listen }),
      Context.add(AuthDatabase, { db: auth, schema: authTables }),
    );
  }),
).pipe(Layer.provide(Reactivity.layer));
