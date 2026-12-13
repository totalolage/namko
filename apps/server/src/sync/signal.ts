import * as Schema from "effect/Schema";

export { syncChannel } from "@namko/db";

/** Payload of a PostgreSQL notification on the sync channel. */
export const SyncSignal = Schema.Union([
  Schema.Struct({ cursor: Schema.Int }),
  Schema.Struct({ revoked: Schema.String }),
]);
export type SyncSignal = typeof SyncSignal.Type;

export const SyncSignalJson = Schema.fromJsonString(SyncSignal);
