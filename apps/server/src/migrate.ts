import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import { migrateHousehold } from "../../../packages/db/src/migrate";

BunRuntime.runMain(migrateHousehold);
