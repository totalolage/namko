import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { Notifications, syncChannel } from "../src/client";
import { pgliteLayer } from "../src/testing";

test("the PGlite layer runs migrations, transactions and notifications", async () => {
  const program = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const notifications = yield* Notifications;
    const received = yield* notifications
      .listen(syncChannel)
      .pipe(Stream.take(1), Stream.runCollect, Effect.forkScoped);
    // The listener subscribes asynchronously, so notify until it has heard one; a
    // fixed delay loses the notification whenever the subscriber starts late.
    const notify = sql.withTransaction(sql`SELECT pg_notify(${syncChannel}, 'one')`);
    const notifying = yield* notify.pipe(
      Effect.repeat(Schedule.spaced("10 millis")),
      Effect.forkScoped,
    );
    const heard = yield* Fiber.join(received);
    yield* Fiber.interrupt(notifying);
    const failed = yield* sql
      .withTransaction(
        Effect.andThen(
          sql`INSERT INTO household_seed (email) VALUES ('root@example.test')`,
          Effect.fail("boom"),
        ),
      )
      .pipe(Effect.flip);
    const rows = yield* sql<{ count: number }>`SELECT count(*)::int AS count FROM household_seed`;
    return { failed, rows, received: heard };
  }).pipe(Effect.scoped, Effect.provide(pgliteLayer));
  const result = await Effect.runPromise(program);
  expect(result.failed).toBe("boom");
  expect(result.rows).toEqual([{ count: 0 }]);
  expect([...result.received]).toEqual(["one"]);
}, 30000);
