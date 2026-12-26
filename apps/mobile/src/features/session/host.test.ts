import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import type { ClientState, Intent } from "../core";
import { initialState } from "./gate";
import { type ClientPort, makeHost } from "./host";

function fakeClient(fail = false) {
  const calls: string[] = [];
  let listener: (state: ClientState) => void = () => undefined;
  const port: ClientPort<string, never> = {
    subscribe: (next) => {
      listener = next;
      return () => undefined;
    },
    start: Effect.sync(() => {
      calls.push("start");
      listener({ ...initialState, status: "ready", membership: "m" });
    }),
    sync: Effect.sync(() => calls.push("sync")),
    send: (intent: Intent) =>
      fail ? Effect.fail("storage") : Effect.sync(() => calls.push(`send:${intent.kind}`)),
    photo: () => Effect.succeed("image-id"),
    logout: Effect.sync(() => calls.push("logout")),
    stop: Effect.sync(() => calls.push("stop")),
  };
  return { port, calls };
}

test("opens the client once, mirrors its state and retries through sync", async () => {
  const { port, calls } = fakeClient();
  let opened = 0;
  const host = makeHost(
    Effect.sync(() => {
      opened += 1;
    }).pipe(Effect.as(port)),
  );
  let notified = 0;
  const stop = host.subscribe(() => {
    notified += 1;
  });
  expect(host.snapshot().client.status).toBe("loading");
  await Effect.runPromise(host.start);
  expect(host.snapshot().client).toMatchObject({ status: "ready", membership: "m" });
  await Effect.runPromise(host.retry);
  expect(
    await Effect.runPromise(host.photo({ type: "image/jpeg", bytes: new Uint8Array([5]) })),
  ).toBe("image-id");
  await Effect.runPromise(host.send({ kind: "unit", unit: "hrnek" }));
  await Effect.runPromise(host.logout);
  await Effect.runPromise(host.stop);
  expect(calls).toEqual(["start", "sync", "send:unit", "logout", "stop"]);
  expect(opened).toBe(1);
  expect(notified).toBe(1);
  stop();
});

test("a failed local write is shown until the next write succeeds", async () => {
  const failing = fakeClient(true);
  const host = makeHost(Effect.succeed(failing.port));
  await Effect.runPromise(host.start);
  await Effect.runPromise(host.send({ kind: "unit", unit: "hrnek" }));
  expect(host.snapshot().failed).toBe(true);
});

test("an unavailable client opens the first-sync retry state, and writes wait for it", async () => {
  const host = makeHost<string, string, never>(Effect.fail("no storage"));
  await Effect.runPromise(host.send({ kind: "unit", unit: "hrnek" }));
  await Effect.runPromise(host.logout);
  await Effect.runPromise(host.stop);
  await Effect.runPromise(host.retry);
  expect(host.snapshot().client.status).toBe("error");
  expect(host.snapshot().failed).toBe(false);
});
