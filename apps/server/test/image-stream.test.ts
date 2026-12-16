import { expect, test } from "bun:test";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ApiError } from "../src/http/errors";
import { Generation } from "../src/photos/generation";
import { startWithGeneration } from "./harness";

test("a member sees previews before completion and sanitized stream failures", async () => {
  const account = "cook@example.test";
  const finish = await Effect.runPromise(Deferred.make<void>());
  const harness = await startWithGeneration({
    seed: account,
    generation: Layer.succeed(Generation, {
      generate: Effect.fn("test.draw")(function* (
        ...[subject, preview]: Parameters<typeof Generation.Service.generate>
      ) {
        if (subject.name === "Fail")
          return yield* ApiError.make({ status: 429, body: { error: "private" } });
        if (preview !== undefined) yield* preview(new Uint8Array([255, 216, 255]));
        if (subject.name === "Interrupted")
          return yield* ApiError.make({ status: 502, body: { error: "private" } });
        yield* Deferred.await(finish);
        return new Uint8Array([255, 216, 255, 217]);
      }),
    }),
  });
  try {
    const cook = harness.as(account);
    const membership = await Effect.runPromise(cook.membership);
    const request = async (name: string, member = membership) =>
      Effect.runPromise(
        cook.request("POST", "/api/photos/generate", {
          type: "application/json",
          accept: "application/x-ndjson",
          body: new Uint8Array(
            await Response.json({ name, membership: member, ingredients: [] }).arrayBuffer(),
          ),
        }),
      );
    expect((await request("Meal", "stale")).status).not.toBe(200);
    const result = await request("Meal");
    expect(result.headers.get("content-type")).toContain("application/x-ndjson");
    expect(result.headers.get("cache-control")).toContain("no-store");
    const reader = result.body?.getReader();
    const decoder = new TextDecoder();
    expect(decoder.decode((await reader?.read())?.value)).toBe(
      '{"type":"preview","image":"/9j/"}\n',
    );
    await Deferred.succeed(finish, undefined).pipe(Effect.runPromise);
    expect(decoder.decode((await reader?.read())?.value)).toBe(
      '{"type":"complete","image":"/9j/2Q=="}\n',
    );
    expect((await reader?.read())?.done).toBe(true);
    expect(await (await request("Fail")).text()).toBe('{"type":"error","status":429}\n');
    expect(await (await request("Interrupted")).text()).toBe(
      '{"type":"preview","image":"/9j/"}\n{"type":"error","status":502}\n',
    );
    expect(await Effect.runPromise(harness.sql("SELECT * FROM photo"))).toEqual([]);
  } finally {
    await Deferred.succeed(finish, undefined).pipe(Effect.runPromise);
    await harness.close();
  }
});
