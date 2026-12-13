import { expect, test } from "bun:test";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as SqliteClient from "@effect/sql-sqlite-bun/SqliteClient";
import * as Effect from "effect/Effect";
import * as EventGroup from "effect/eventlog/EventGroup";
import * as EventJournal from "effect/eventlog/EventJournal";
import * as EventLog from "effect/eventlog/EventLog";
import * as EventLogEncryption from "effect/eventlog/EventLogEncryption";
import * as SqlEventJournal from "effect/eventlog/SqlEventJournal";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { projectPurchases, ShoppingAction } from "../src/purchases";

const shopping = EventGroup.empty.add({
  tag: "Shopping",
  primaryKey: () => "trip",
  payload: ShoppingAction,
});
const schema = EventLog.schema(shopping);
type Action = typeof ShoppingAction.Type;

function session(filename: string, actions: readonly Action[]) {
  const history: Action[] = [];
  const handlers = EventLog.group(shopping, (h) =>
    h.handle("Shopping", ({ payload }) =>
      Effect.sync(() => {
        history.push(payload);
      }),
    ),
  );
  const identity = Layer.effect(EventLog.Identity, EventLog.makeIdentity).pipe(
    Layer.provide(EventLogEncryption.layerSubtle),
  );
  const journal = openJournal(filename);
  const runtime = EventLog.layer(schema, handlers, { replay: true }).pipe(
    Layer.provide([identity, journal]),
  );
  return Effect.gen(function* () {
    const write = yield* EventLog.makeClient(schema);
    for (const payload of actions) yield* write({ event: "Shopping", payload });
    return projectPurchases(history);
  }).pipe(Effect.provide(runtime));
}

test("SQLite EventLog rebuilds a closed trip and preserves independent purchases", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = yield* fs.makeTempFileScoped();
    const buy = { kind: "buy", id: "a", item: "milk" } as const;
    const bread = { kind: "buy", id: "c", item: "bread" } as const;
    yield* session(file, [buy, buy, { ...buy, id: "b" }, bread, { kind: "close" }]);
    const reopened = yield* session(file, []);
    expect(reopened.closed).toBe(true);
    expect(reopened.purchases).toEqual(
      new Map([
        ["a", "milk"],
        ["b", "milk"],
        ["c", "bread"],
      ]),
    );
    yield* session(file, [{ kind: "undo", id: "a" }, buy]);
    expect((yield* session(file, [])).purchases).toEqual(
      new Map([
        ["b", "milk"],
        ["c", "bread"],
      ]),
    );
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer), Effect.runPromise));

function openJournal(filename: string) {
  return SqlEventJournal.layer().pipe(Layer.provide(SqliteClient.layer({ filename })));
}

test("unacknowledged writes survive interruption and imports deduplicate on retry", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const source = yield* fs.makeTempFileScoped();
    const target = yield* fs.makeTempFileScoped();
    const remoteId = EventJournal.makeRemoteIdUnsafe();
    yield* session(source, [{ kind: "buy", id: "a", item: "milk" }]);
    const deliver = (entry: EventJournal.Entry) =>
      Effect.gen(function* () {
        const journal = yield* EventJournal.EventJournal;
        return yield* journal.writeFromRemote({
          remoteId,
          entries: [EventJournal.RemoteEntry.make({ entry, remoteSequence: 0 })],
          effect: () => Effect.void,
        });
      }).pipe(Effect.provide(openJournal(target)));
    const upload = (loseReply: boolean) =>
      Effect.gen(function* () {
        const journal = yield* EventJournal.EventJournal;
        return yield* journal.withRemoteUncommited(remoteId, ([entry]) =>
          Effect.gen(function* () {
            const result = yield* deliver(entry);
            if (loseReply) return yield* Effect.fail("lost reply");
            yield* journal.writeRemoteAcks({
              remoteId,
              acks: [{ entryId: entry.id, sequence: 0 }],
            });
            return result.duplicateEntries.length;
          }),
        );
      }).pipe(Effect.provide(openJournal(source)));
    const failure = yield* Effect.flip(upload(true));
    expect(failure).toBe("lost reply");
    const retry = yield* upload(false);
    expect(retry).toEqual(Option.some(1));
    expect((yield* session(target, [])).purchases.get("a")).toBe("milk");
    const afterAck = yield* upload(false);
    expect(afterAck).toEqual(Option.none());
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer), Effect.runPromise));
