import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { admission, canRemove } from "../../apps/server/src/household/policy";
import { selectUpdate } from "../../apps/server/src/release/expo";
import type { ReleaseIndex } from "../../apps/server/src/release/model";
import { createMemoryStore } from "../../packages/core/src/client-store";
import { project } from "../../packages/core/src/list";
import type { Operation } from "../../packages/core/src/operations";

const common = { v: 1, trip: 0, membership: "writer", item: "x", unit: "kg" } as const;
const changes: Operation[] = [
  { ...common, kind: "add", name: "Chléb", amount: 1, id: "add", at: 1 },
  { ...common, kind: "remove", id: "remove", at: 2 },
];
test("a lost acknowledgement and repeated page retain one copy, including the tombstone", () =>
  Effect.gen(function* () {
    const source = createMemoryStore();
    const target = createMemoryStore();
    for (const [index, op] of changes.entries()) {
      yield* source.record(op);
      const before = yield* source.open("writer");
      expect(before.pending).toEqual([op.id]);
      yield* source.record(op);
      const retry = yield* source.open("writer");
      expect(retry).toEqual(before);
      yield* source.acknowledge([op]);
      const acknowledged = yield* source.open("writer");
      expect(acknowledged.pending).toEqual([]);
      const page = { membership: "reader", operations: [op], cursor: index + 1 };
      const interrupted = yield* target.open("reader");
      expect(interrupted.cursor).toBe(index);
      yield* target.apply(page);
      yield* target.apply(page);
      const durable = yield* target.open("reader");
      expect(durable.cursor).toBe(index + 1);
      expect(durable.operations).toEqual(changes.slice(0, index + 1));
      expect(project(durable.operations).rows).toHaveLength(1 - index);
    }
    yield* target.forget("reader");
    const fresh = yield* target.open("readmitted");
    expect(fresh).toEqual({ operations: [], cursor: 0, pending: [] });
  }).pipe(Effect.runPromise));

test("removed accounts need a fresh invitation, whatever happened to their request", () => {
  for (const request of ["none", "pending", "declined", "approved", "superseded"] as const) {
    for (const invited of [false, true]) {
      expect(
        admission({
          active: false,
          seeded: false,
          rootExists: true,
          removed: true,
          request,
          invited,
        }),
      ).toBe(invited ? "accept-invitation" : "removed");
    }
  }
  const tree = new Map([
    ["a", null],
    ["b", "a"],
    ["c", "b"],
    ["d", "a"],
  ]);
  for (const actor of tree.keys())
    for (const target of tree.keys()) {
      expect(canRemove({ tree, actor, target })).toBe(
        Arr.contains(["ab", "ac", "ad", "bc"], actor + target),
      );
    }
});
test("rollback is offered only to the targeted runtime running a downloaded bundle", () => {
  for (const runtimeVersion of ["a", "b"]) {
    const index: ReleaseIndex = {
      schemaVersion: 1,
      sequence: 2,
      version: "0.1.2",
      origin: "https://example.invalid",
      floors: { minSupportedVersionCode: 0, minSupportedJsApiVersion: 0 },
      apks: [],
      updates: [],
      channels: [
        {
          runtimeVersion,
          current: { kind: "rollBackToEmbedded", body: "directive", signature: "fixture" },
        },
      ],
    };
    for (const requested of ["a", "b"])
      for (const currentUpdateId of ["embedded", "ota"]) {
        const response = selectUpdate({
          protocolVersion: "1",
          platform: "android",
          runtimeVersion: requested,
          currentUpdateId,
          embeddedUpdateId: "embedded",
        })(index);
        expect(response.kind).toBe(
          requested === runtimeVersion && currentUpdateId === "ota" ? "directive" : "none",
        );
      }
  }
});

test("revocation after lease retirement preserves a peer write and fences the old offline session", () =>
  Effect.gen(function* () {
    const store = createMemoryStore();
    yield* store.remember("writer");
    const consent = yield* store.beginSignOut({
      membership: "writer",
      attemptId: "old",
      expectedSessionEpoch: yield* store.sessionEpoch,
      expectedPending: 0,
      now: 0,
      expiresAt: 10,
      lockHeld: false,
    });
    expect(consent.kind).toBe("started");
    if (consent.kind !== "started") return;
    for (const operation of changes) {
      const fenced = yield* Effect.result(store.record(operation, { now: 9 }));
      expect(fenced).toMatchObject({ _tag: "Failure", failure: { reason: "signing-out" } });
    }
    for (const operation of changes) yield* store.record(operation, { now: 10 });
    const finish = { ...consent, now: 11, lockHeld: false };
    const revoked = yield* store.finishSignOut(finish);
    expect(revoked).toBe("expired");
    const session = yield* store.session;
    expect(session._tag).toBe("None");
    const durable = yield* store.open("writer");
    expect(durable.pending).toEqual(["add", "remove"]);
    yield* store.remember("writer");
    yield* store.finishSignOut(finish);
    const newer = yield* store.session;
    expect(newer._tag).toBe("Some");
  }).pipe(Effect.runPromise));
