import { defineConfig } from "drizzle-kit";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const database = Config.option(Config.String("DATABASE_URL"))
  .parse(ConfigProvider.fromEnv({ preserveEmptyStrings: true }))
  .pipe(Effect.runSync);

const base = {
  dialect: "postgresql" as const,
  schema: "./src/schema.ts",
  out: "./drizzle",
  strict: true,
};
export default defineConfig(
  Option.isSome(database) ? { ...base, dbCredentials: { url: database.value } } : base,
);
