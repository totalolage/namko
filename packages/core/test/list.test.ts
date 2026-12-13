import { expect, test } from "bun:test";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as SqliteClient from "@effect/sql-sqlite-bun/SqliteClient";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as EventGroup from "effect/eventlog/EventGroup";
import * as EventJournal from "effect/eventlog/EventJournal";
import * as EventLog from "effect/eventlog/EventLog";
import * as EventLogEncryption from "effect/eventlog/EventLogEncryption";
import * as SqlEventJournal from "effect/eventlog/SqlEventJournal";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { project } from "../src/list";
import { Operation } from "../src/operations";

const shopping = EventGroup.empty.add({
  tag: "HouseholdV1",
  primaryKey: (o) => o.id,
  payload: Operation,
});
const schema = EventLog.schema(shopping);
function session(filename: string, operations: readonly Operation[]) {
  const history: Operation[] = [];
  const handlers = EventLog.group(shopping, (h) =>
    h.handle("HouseholdV1", ({ payload }) =>
      Effect.sync(() => {
        history.push(payload);
      }),
    ),
  );
  const identity = Layer.effect(EventLog.Identity, EventLog.makeIdentity).pipe(
    Layer.provide(EventLogEncryption.layerSubtle),
  );
  const journal = SqlEventJournal.layer().pipe(Layer.provide(SqliteClient.layer({ filename })));
  const runtime = EventLog.layer(schema, handlers, { replay: true }).pipe(
    Layer.provide([identity, journal]),
  );
  return Effect.gen(function* () {
    const write = yield* EventLog.makeClient(schema);
    for (const payload of operations) yield* write({ event: "HouseholdV1", payload });
    return Arr.map(project(history).rows, (row) => row.due);
  }).pipe(Effect.provide(runtime));
}
test("partial purchase, restart, undo and fresh tick survive duplicates", () =>
  Effect.gen(function* () {
    const base = { v: 1, membership: "m", trip: 0, at: 1 } as const;
    const buy = {
      ...base,
      id: "b",
      kind: "buy",
      item: "milk",
      unit: "l",
      amount: 1,
      purchase: "p",
    } as const;
    const undo = { ...base, id: "u", kind: "undo", purchase: "p" } as const;
    const fs = yield* FileSystem.FileSystem;
    const file = yield* fs.makeTempFileScoped();
    yield* session(file, [
      { ...base, id: "a", kind: "add", item: "milk", name: "Milk", unit: "l", amount: 3 },
      { ...base, id: "c", kind: "add", item: "bread", name: "Bread", unit: "ks", amount: 1 },
      buy,
    ]);

    const partial = yield* session(file, []);
    expect(partial).toEqual([2, 1]);
    yield* session(file, [undo]);
    const undone = yield* session(file, []);
    expect(undone).toEqual([3, 1]);
    yield* session(file, [{ ...buy, id: "d", purchase: "fresh" }, buy, undo]);
    const retried = yield* session(file, []);
    expect(retried).toEqual([2, 1]);
    const remoteId = EventJournal.makeRemoteIdUnsafe();
    const pending = yield* Effect.gen(function* () {
      const journal = yield* EventJournal.EventJournal;
      return yield* journal.withRemoteUncommited(remoteId, (entries) =>
        Effect.succeed(entries.length),
      );
    }).pipe(
      Effect.provide(
        SqlEventJournal.layer().pipe(Layer.provide(SqliteClient.layer({ filename: file }))),
      ),
    );
    expect(pending).toEqual(Option.some(7));
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer), Effect.runPromise));
