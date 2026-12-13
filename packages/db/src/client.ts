import { PgClient } from "@effect/sql-pg";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export const databaseUrl = Config.Redacted("DATABASE_URL");
export const database = PgClient.layerConfig({ url: databaseUrl, prepare: Config.succeed(false) });

export const checkDatabase = Effect.fn("checkDatabase")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`SELECT email FROM household_seed LIMIT 0`;
});
