import { afterEach, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import type { BeginSignOutResult } from "../../../../../packages/core/src/client-store";
import { setLocale } from "../../locale";
import { SecretStore, sessionKey } from "./android-handoff";
import { signOutWithConsent } from "./confirm-sign-out";

afterEach(() => setLocale("cs"));

interface Scenario {
  readonly pending: number;
  readonly changes?: readonly number[];
  readonly stale?: boolean;
  readonly busy?: boolean;
  readonly cancelAt?: number;
  readonly android?: boolean;
  readonly response?: "offline" | number;
}

async function run(input: Scenario) {
  const calls: string[] = [];
  const snapshots: string[] = [];
  const prompts: string[] = [];
  const changes = [...(input.changes ?? [])];
  const fetch = (): Promise<Response> => {
    calls.push("post");
    if (input.response === "offline") return Promise.reject(new TypeError("disconnected"));
    return Promise.resolve(Response.json({}, { status: input.response ?? 200 }));
  };
  const http = FetchHttpClient.layer.pipe(
    Layer.provide(
      Layer.succeed(FetchHttpClient.Fetch)(Object.assign(fetch, { preconnect: () => undefined })),
    ),
  );
  const secrets = Layer.succeed(SecretStore)({
    get: () => Effect.succeedSome('{"token":"test","expiresAt":"2999-01-01T00:00:00.000Z"}'),
    remove: (key) => Effect.sync(() => calls.push(`remove:${key}`)),
    set: () => Effect.void,
  });
  const result = await Effect.runPromise(
    signOutWithConsent({
      config: { origin: "https://h.example" },
      android: input.android ?? false,
      confirm: (message) => Effect.sync(() => prompts.push(message) !== input.cancelAt),
      host: {
        signOutSnapshot: Effect.succeed({
          pending: input.pending,
          membership: "m",
          sessionEpoch: 7,
        }),
        beginSignOut: (expected) =>
          Effect.sync((): BeginSignOutResult => {
            snapshots.push(`${expected.membership}:${expected.sessionEpoch}`);
            calls.push(`begin:${expected.pending}`);
            if (input.stale === true) return { kind: "stale" };
            if (input.busy === true) return { kind: "busy" };
            const pending = changes.shift();
            return pending === undefined
              ? { kind: "started", attemptId: "owner", sessionEpoch: 7 }
              : { kind: "changed", pending, membership: "m", sessionEpoch: 7 };
          }),
        finishSignOut: ({ attemptId, sessionEpoch }) =>
          Effect.sync(() => {
            calls.push(`finish:${attemptId}:${sessionEpoch}`);
            return "released";
          }),
        cancelSignOut: (id) => Effect.sync(() => calls.push(`cancel:${id}`)),
      },
    }).pipe(Effect.provide(Layer.merge(http, secrets)), Effect.result),
  );
  return { calls, prompts, result, snapshots };
}

test("no pending edits skips confirmation but still fences the POST", async () => {
  const { calls, prompts } = await run({ pending: 0 });
  expect(prompts).toEqual([]);
  expect(calls).toEqual(["begin:0", "post", "finish:owner:7"]);
});

test("cancel leaves the session untouched and busy never revokes", async () => {
  const { calls, prompts } = await run({ pending: 12, cancelAt: 1 });
  expect(prompts[0]).toContain("12");
  expect(prompts[0]).toContain("stejnému účtu");
  expect(prompts[0]).not.toContain("token");
  expect(calls).toEqual([]);
  expect((await run({ pending: 1, busy: true })).calls).toEqual(["begin:1"]);
});

test("each change from zero to one to two requires fresh consent", async () => {
  const { calls, prompts, snapshots } = await run({ pending: 0, changes: [1, 2] });
  expect(snapshots).toEqual(["m:7", "m:7", "m:7"]);
  expect(prompts).toHaveLength(2);
  expect(prompts[0]).toContain("1");
  expect(prompts[1]).toContain("2");
  expect(calls).toEqual(["begin:0", "begin:1", "begin:2", "post", "finish:owner:7"]);
  expect((await run({ pending: 1, changes: [2], cancelAt: 2 })).calls).toEqual(["begin:1"]);
});

test("a count that settles during the prompt also needs renewed consent", async () => {
  const { calls, prompts } = await run({ pending: 1, changes: [0], cancelAt: 2 });
  expect(prompts[1]).toContain("0");
  expect(calls).toEqual(["begin:1"]);
});

test("a failed browser POST cancels only its own attempt and surfaces failure", async () => {
  const failures = await Promise.all([
    run({ pending: 1, response: "offline" }),
    run({ pending: 1, response: 503 }),
  ]);
  for (const { calls, result } of failures) {
    expect(result._tag).toBe("Failure");
    expect(calls).toEqual(["begin:1", "post", "cancel:owner"]);
  }
});

test("Android warns about local credentials and removes them even without a connection", async () => {
  setLocale("uk");
  const { calls, prompts } = await run({ pending: 3, android: true, response: "offline" });
  expect(prompts[0]).toContain("3");
  expect(prompts[0]).toContain("токен");
  expect(prompts[0]).toContain("той самий обліковий запис");
  expect(calls).toEqual(["begin:3", "post", `remove:${sessionKey}`, "finish:owner:7"]);
});

test("stale consent skips revocation and preserves Android credentials", async () => {
  const attempts = await Promise.all([
    run({ pending: 1, stale: true }),
    run({ pending: 1, android: true, stale: true }),
  ]);
  for (const { calls, result } of attempts) {
    expect(result._tag).toBe("Success");
    expect(calls).toEqual(["begin:1"]);
  }
});
