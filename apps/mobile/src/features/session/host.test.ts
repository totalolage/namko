import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import type { ClientState, Edit } from "../core";
import { initialState } from "./gate";
import { type ClientPort, makeHost } from "./host";

function fakeClient(fail = false) {
  const calls: string[] = [];
  let listener: (state: ClientState) => void = () => undefined;
  const enrichment = new Set<(membership: string) => void>();
  const port: ClientPort<string, never> = {
    onEnrichment: (next) => {
      enrichment.add(next);
      return () => enrichment.delete(next);
    },
    subscribe: (next) => {
      listener = next;
      return () => undefined;
    },
    start: Effect.sync(() => {
      calls.push("start");
      listener({ ...initialState, status: "ready", membership: "m" });
    }),
    wake: Effect.sync(() => calls.push("wake")),
    signOutSnapshot: Effect.succeed({ pending: 2, membership: "m", sessionEpoch: 5 }),
    beginSignOut: (expected) =>
      Effect.sync(() => {
        calls.push(`begin:${expected.pending}`);
        return { kind: "started", attemptId: "a", sessionEpoch: 5 };
      }),
    cancelSignOut: (id) => Effect.sync(() => calls.push(`cancel:${id}`)),
    finishSignOut: ({ attemptId, sessionEpoch }) =>
      Effect.sync(() => {
        calls.push(`finish:${attemptId}:${sessionEpoch}`);
        return "released";
      }),
    sync: Effect.sync(() => calls.push("sync")),
    send: (edit: Edit) =>
      fail
        ? Effect.fail("storage")
        : Effect.sync(() => calls.push(`send:${"decide" in edit ? "decide" : edit.kind}`)),
    photo: () => Effect.succeed("image-id"),
    logout: Effect.sync(() => calls.push("logout")),
    stop: Effect.sync(() => calls.push("stop")),
  };
  return { port, calls, enrichment };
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

test("the unopened host cannot authorize sign-out and delegates after opening", async () => {
  const { port, calls } = fakeClient();
  const host = makeHost(Effect.succeed(port));
  const token = { attemptId: "a", sessionEpoch: 5 };
  const disconnected = await Effect.runPromise(host.signOutSnapshot);
  expect(await Effect.runPromise(host.beginSignOut(disconnected))).toEqual({ kind: "busy" });
  await Effect.runPromise(host.cancelSignOut("a"));
  expect(await Effect.runPromise(host.finishSignOut(token))).toBe("expired");
  expect(calls).toEqual([]);
  await Effect.runPromise(host.start);
  await Effect.runPromise(host.wake);
  const consent = await Effect.runPromise(host.signOutSnapshot);
  expect(consent).toEqual({ pending: 2, membership: "m", sessionEpoch: 5 });
  expect(await Effect.runPromise(host.beginSignOut(consent))).toEqual({
    kind: "started",
    ...token,
  });
  await Effect.runPromise(host.cancelSignOut("a"));
  expect(await Effect.runPromise(host.finishSignOut(token))).toBe("released");
  expect(calls).toEqual(["start", "wake", "begin:2", "cancel:a", "finish:a:5"]);
});

test("enrichment subscriptions can start and stop before or after opening", async () => {
  const { port, enrichment } = fakeClient();
  const host = makeHost(Effect.succeed(port));
  const signals: string[] = [];
  const cancel = host.onEnrichment(() => signals.push("cancelled"));
  const early = host.onEnrichment((membership) => signals.push(membership));
  cancel();
  await Effect.runPromise(host.start);
  const late = host.onEnrichment((membership) => signals.push(membership));
  for (const listener of enrichment) listener("m");
  expect(signals).toEqual(["m", "m"]);
  early();
  late();
  expect(enrichment.size).toBe(0);
});
