import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { decode, type Harness, realDatabase, run, startHarness } from "./harness";

const Page = Schema.Struct({
  operations: Schema.Array(Schema.Struct({ id: Schema.String })),
  cursor: Schema.Int,
  more: Schema.Boolean,
});
const Pending = Schema.Struct({ requests: Schema.Array(Schema.Struct({ id: Schema.String })) });
const Pushed = Schema.Struct({ accepted: Schema.Array(Schema.String) });
const rootEmail = "root@example.test";
const emails = [rootEmail, "a@example.test", "b@example.test", "c@example.test"];

// Runs when deploy/check-db.sh or a developer points NAMKO_TEST_DATABASE_URL at PostgreSQL.
describe.skipIf(Option.isNone(realDatabase))("real PostgreSQL contention", () => {
  let harness: Harness;
  let members: ReadonlyArray<readonly [string, string]> = [];

  beforeEach(async () => {
    harness = await startHarness(rootEmail);
    members = await Effect.gen(function* () {
      const root = yield* harness.as(rootEmail).membership;
      const rest = yield* Effect.forEach(
        Arr.drop(emails, 1),
        (email) =>
          Effect.andThen(
            harness
              .as(rootEmail)
              .call("POST", "/api/household/invitations", { membership: root, email }),
            Effect.map(harness.as(email).membership, (id) => [email, id] as const),
          ),
        { concurrency: 1 },
      );
      return [[rootEmail, root] as const, ...rest];
    }).pipe(Effect.runPromise);
  });
  afterEach(() => harness.close());

  const op = (membership: string, id: string) => ({
    v: 1,
    id,
    membership,
    trip: 0,
    at: 1,
    kind: "remove",
    item: "milk",
    unit: "l",
  });
  const push = (email: string, membership: string, operations: ReadonlyArray<Schema.Json>) =>
    harness.as(email).call("POST", "/api/sync/push", { membership, operations: [...operations] });
  const rootId = () => members[0]?.[1] ?? "";
  const page = (cursor: number, limit: number) =>
    harness
      .as(rootEmail)
      .call("GET", `/api/sync/pull?membership=${rootId()}&cursor=${cursor}&limit=${limit}`)
      .pipe(Effect.flatMap((reply) => decode(Page)(reply.body)));

  test(
    "concurrent pushes and pulls never skip a committed operation",
    run(
      Effect.gen(function* () {
        const seen = yield* Ref.make<ReadonlySet<string>>(new Set());
        const cursor = yield* Ref.make(0);
        const pullOnce = Effect.gen(function* () {
          const value1 = yield* Ref.get(cursor);
          const result = yield* page(value1, 7);
          yield* Ref.update(
            seen,
            (ids) => new Set([...ids, ...Arr.map(result.operations, (o) => o.id)]),
          );
          yield* Ref.set(cursor, result.cursor);
          return result.more;
        });
        const writers = Effect.forEach(
          members,
          ([email, id]) =>
            Effect.forEach(
              Arr.range(0, 14),
              (i) => push(email, id, [op(id, `${email}-${i}-a`), op(id, `${email}-${i}-b`)]),
              { concurrency: 1 },
            ),
          { concurrency: "unbounded" },
        );
        const reader = pullOnce.pipe(Effect.forever, Effect.forkScoped);
        yield* reader;
        const replies = yield* writers;
        expect(Arr.every(Arr.flatten(replies), (reply) => reply.status === 200)).toBe(true);
        yield* pullOnce.pipe(Effect.repeat({ while: (more) => more }));
        yield* pullOnce;
        const value2 = yield* Ref.get(seen);
        expect(value2.size).toBe(members.length * 30);
        const value3 = yield* Ref.get(cursor);
        expect(value3).toBe(members.length * 30);
      }).pipe(Effect.scoped),
    ),
    60000,
  );

  test(
    "a retried operation racing itself is stored once",
    run(
      Effect.gen(function* () {
        const [email, id] = members[1] ?? ["", ""];
        const replies = yield* Effect.all(
          Arr.makeBy(8, () => push(email, id, [op(id, "racing-retry")])),
          { concurrency: "unbounded" },
        );
        expect(Arr.map(replies, (reply) => reply.status)).toEqual(Arr.makeBy(8, () => 200));
        const bodies = yield* Effect.forEach(replies, (reply) => decode(Pushed)(reply.body), {
          concurrency: 1,
        });
        expect(Arr.filter(bodies, (body) => body.accepted.length === 1)).toHaveLength(1);
        const stored = yield* harness.sql("SELECT count(*)::int AS n FROM sync_operation");
        expect(stored).toEqual([{ n: 1 }]);
      }),
    ),
    60000,
  );

  test(
    "racing decisions on one request have exactly one winner",
    run(
      Effect.gen(function* () {
        yield* Effect.forEach(
          Arr.range(0, 3),
          (i) => harness.as(`r${i}@example.test`).call("GET", "/api/household"),
          { concurrency: 1 },
        );
        const view = yield* harness
          .as(rootEmail)
          .call("GET", `/api/household/members?membership=${rootId()}`)
          .pipe(Effect.flatMap((reply) => decode(Pending)(reply.body)));
        expect(view.requests).toHaveLength(4);
        const rounds = yield* Effect.forEach(
          view.requests,
          (request) =>
            Effect.all(
              Arr.map(members, ([email, id], i) =>
                harness.as(email).call("POST", `/api/household/requests/${request.id}`, {
                  membership: id,
                  decision: i % 2 === 0 ? "approve" : "decline",
                }),
              ),
              { concurrency: "unbounded" },
            ),
          { concurrency: 1 },
        );
        for (const replies of rounds) {
          const winners = Arr.filter(replies, (reply) => reply.status === 200);
          const losers = Arr.filter(replies, (reply) => reply.status !== 200);
          expect(winners).toHaveLength(1);
          expect(losers).toEqual(
            Arr.map(losers, () => ({ status: 409, body: winners[0]?.body ?? null })),
          );
        }
      }),
    ),
    60000,
  );

  test(
    "writes racing a removal are either acknowledged and stored or rejected and absent",
    run(
      Effect.gen(function* () {
        const [email, id] = members[3] ?? ["", ""];
        const [replies, removal] = yield* Effect.all(
          [
            Effect.all(
              Arr.makeBy(20, (i) => push(email, id, [op(id, `race-${i}`)])),
              { concurrency: "unbounded" },
            ),
            harness
              .as(rootEmail)
              .call("DELETE", `/api/household/members/${id}?membership=${rootId()}`),
          ],
          { concurrency: "unbounded" },
        );
        expect(removal.status).toBe(200);
        const rows = yield* harness
          .sql("SELECT id FROM sync_operation")
          .pipe(Effect.flatMap(decode(Schema.Array(Schema.Struct({ id: Schema.String })))));
        const stored = new Set(Arr.map(rows, (row) => row.id));
        expect(Arr.map(replies, (reply, i) => [reply.status, stored.has(`race-${i}`)])).toEqual(
          Arr.map(replies, (reply) => [reply.status, reply.status === 200]),
        );
        expect(Arr.every(replies, (reply) => reply.status === 200 || reply.status === 403)).toBe(
          true,
        );
      }),
    ),
    60000,
  );
});
