import { Notifications } from "@namko/db";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { NewOperation, Operation } from "../../../../packages/core/src/operations";
import type { Viewer } from "../auth/identity";
import { bindTo } from "../context";
import { Household, householdLock } from "../household/service";
import { ApiError, invalid } from "../http/errors";
import { type SyncSignal, SyncSignalJson, syncChannel } from "./signal";

// Pushes serialize on this lock, so cursor order equals commit order.
const syncLock = 7_311_002;
export const maxBatch = 500;

export const PushBody = Schema.Struct({
  membership: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
  operations: Schema.Array(Schema.Unknown).check(Schema.isMaxLength(maxBatch)),
});

// New writes must satisfy NewOperation; legacy buy shapes trigger an upgrade prompt instead of 400.
const decodeNewOperation = Schema.decodeUnknownEffect(NewOperation);
const isLegacyOperation = Schema.is(Operation);
const encodeOperation = Schema.encodeEffect(Schema.fromJsonString(Operation));
const upgradeForPositiveBuy = ApiError.make({
  status: 426,
  body: { _tag: "UpgradeRequired", minSupportedVersionCode: 1, minSupportedJsApiVersion: 7 },
});
const encodeSignal = Schema.encodeEffect(SyncSignalJson);
const decodeSignal = Schema.decodeUnknownOption(SyncSignalJson);

type Outcome =
  | { readonly kind: "accepted" | "duplicate"; readonly id: string }
  | { readonly kind: "superseded"; readonly id: string; readonly winner: string };

const latest = Effect.flatMap(
  SqlClient.SqlClient,
  (sql) => sql<{ cursor: number }>`
    SELECT coalesce(max(seq), 0)::int AS cursor FROM sync_operation`,
).pipe(Effect.map((rows) => rows[0]?.cursor ?? 0));

/** The first resolve for a conflict in cursor order wins. */
const resolve = Effect.fn("Sync.resolve")(function* (id: string, conflict: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO resolution (conflict, operation_id) VALUES (${conflict}, ${id})
    ON CONFLICT (conflict) DO NOTHING`;
  const [winner] = yield* sql<{ operation_id: string }>`
    SELECT operation_id FROM resolution WHERE conflict = ${conflict}`;
  return winner === undefined || winner.operation_id === id
    ? ({ kind: "accepted", id } satisfies Outcome)
    : ({ kind: "superseded", id, winner: winner.operation_id } satisfies Outcome);
});

const storeOne = Effect.fn("Sync.storeOne")(function* (membership: string, operation: Operation) {
  const sql = yield* SqlClient.SqlClient;
  const [stored] = yield* sql<{ membership_id: string }>`
    SELECT membership_id FROM sync_operation WHERE id = ${operation.id}`;
  if (stored !== undefined && stored.membership_id !== membership) {
    return yield* ApiError.make({ status: 409, body: { error: "id-conflict", id: operation.id } });
  }
  if (stored !== undefined) return { kind: "duplicate", id: operation.id } satisfies Outcome;
  const body = yield* encodeOperation(operation).pipe(Effect.orDie);
  yield* sql`INSERT INTO sync_operation (id, membership_id, trip, at, kind, body)
    VALUES (${operation.id}, ${membership}, ${operation.trip}, ${operation.at}, ${operation.kind},
    ${body}::jsonb)`;
  if (operation.kind === "resolve") return yield* resolve(operation.id, operation.conflict);
  return { kind: "accepted", id: operation.id } satisfies Outcome;
});

/** Stores a decoded batch in one transaction and tells listeners about the new cursor. */
const commit = Effect.fn("Sync.commit")(function* (
  viewer: Viewer,
  membership: string,
  operations: ReadonlyArray<Operation>,
) {
  const sql = yield* SqlClient.SqlClient;
  const household = yield* Household;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      // Removal holds the household lock exclusively, so a removed member cannot commit after it.
      yield* sql`SELECT pg_advisory_xact_lock_shared(${householdLock})`;
      yield* sql`SELECT pg_advisory_xact_lock(${syncLock})`;
      yield* household.requireMember(viewer, membership);
      const results = yield* Effect.forEach(
        operations,
        (operation) => storeOne(membership, operation),
        { concurrency: 1 },
      );
      if (Arr.some(results, (result) => result.kind !== "duplicate")) {
        const cursor = yield* latest;
        const payload = yield* encodeSignal({ cursor }).pipe(Effect.orDie);
        yield* sql`SELECT pg_notify(${syncChannel}, ${payload})`;
      }
      return results;
    }),
  );
});

/** Commits the whole batch before answering. A retried ID has no further effect. */
const push = Effect.fn("Sync.push")(function* (viewer: Viewer, body: typeof PushBody.Type) {
  const operations = yield* Effect.forEach(body.operations, (input) => decodeNewOperation(input), {
    concurrency: 1,
  }).pipe(
    Effect.mapError(() =>
      Arr.every(body.operations, isLegacyOperation) ? upgradeForPositiveBuy : invalid,
    ),
  );
  if (!Arr.every(operations, (operation) => operation.membership === body.membership)) {
    return yield* invalid;
  }
  const outcomes = yield* commit(viewer, body.membership, operations);
  return {
    accepted: Arr.flatMap(outcomes, (o) => (o.kind === "duplicate" ? [] : [o.id])),
    duplicate: Arr.flatMap(outcomes, (o) => (o.kind === "duplicate" ? [o.id] : [])),
    superseded: Arr.flatMap(outcomes, (o) =>
      o.kind === "superseded" ? [{ id: o.id, winner: o.winner }] : [],
    ),
  };
});

const pull = Effect.fn("Sync.pull")(function* (
  viewer: Viewer,
  page: { readonly membership: string; readonly cursor: number; readonly limit: number },
) {
  const sql = yield* SqlClient.SqlClient;
  const household = yield* Household;
  yield* household.requireMember(viewer, page.membership);
  const rows = yield* sql<{ seq: number; body: unknown }>`
    SELECT seq::int AS seq, body FROM sync_operation WHERE seq > ${page.cursor}
    ORDER BY seq LIMIT ${page.limit + 1}`;
  const taken = Arr.take(rows, page.limit);
  return {
    operations: Arr.map(taken, (row) => row.body),
    cursor: Option.match(Arr.last(taken), { onNone: () => page.cursor, onSome: (row) => row.seq }),
    more: rows.length > page.limit,
  };
});

/** One listener connection feeds every event stream. It restarts if the connection drops. */
const relay = Effect.fn("Sync.relay")(function* (hub: PubSub.PubSub<SyncSignal>) {
  const notifications = yield* Notifications;
  return yield* notifications.listen(syncChannel).pipe(
    Stream.flatMap((payload) => decodeSignal(payload).pipe(Option.toArray, Stream.fromIterable)),
    Stream.runForEach((signal) => PubSub.publish(hub, signal)),
    Effect.andThen(Effect.sleep("5 seconds")),
    Effect.forever,
  );
});

/** Subscribes before reading the cursor, so no commit falls between them. */
const openSignals = Effect.fn("Sync.openSignals")(function* (hub: PubSub.PubSub<SyncSignal>) {
  const subscription = yield* PubSub.subscribe(hub);
  // Its own scope, so the statement returns the connection instead of leasing it to the stream.
  const cursor = yield* Effect.scoped(latest);
  return Stream.concat(
    Stream.succeed<SyncSignal>({ cursor }),
    Stream.fromSubscription(subscription),
  );
});

const make = Effect.gen(function* () {
  const context = yield* Effect.context<SqlClient.SqlClient | Household>();
  const bind = bindTo(context);
  const hub = yield* PubSub.sliding<SyncSignal>(64);
  yield* relay(hub).pipe(Effect.forkScoped);
  return {
    push: bind(push),
    pull: bind(pull),
    signals: openSignals(hub).pipe(Stream.unwrap, Stream.provideContext(context)),
  } as const;
});

export class Sync extends Context.Service<Sync, Effect.Success<typeof make>>()(
  "@namko/server/sync/service/Sync",
) {
  static readonly layer = Layer.effect(Sync, make);
}
