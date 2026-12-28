import { afterEach, beforeEach, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import { decode, type Harness, run, startHarness } from "./harness";

let harness: Harness;
let root = "";
let ana = "";
const rootEmail = "root@example.test";
const anaEmail = "ana@example.test";

beforeEach(async () => {
  harness = await startHarness(rootEmail);
  await Effect.gen(function* () {
    root = yield* harness.as(rootEmail).membership;
    yield* harness
      .as(rootEmail)
      .call("POST", "/api/household/invitations", { membership: root, email: anaEmail });
    ana = yield* harness.as(anaEmail).membership;
  }).pipe(Effect.runPromise);
});
afterEach(() => harness.close());

let next = 0;
type Fields = Readonly<Record<string, Schema.Json>>;
const op = (membership: string, fields: Fields) => {
  next += 1;
  return { v: 1, id: `op-${next}`, membership, trip: 0, at: 1_700_000_000_000 + next, ...fields };
};
const push = (email: string, membership: string, operations: ReadonlyArray<Schema.Json>) =>
  harness.as(email).call("POST", "/api/sync/push", { membership, operations: [...operations] });
const pull = (email: string, membership: string, cursor: number, limit?: number) =>
  harness
    .as(email)
    .call(
      "GET",
      `/api/sync/pull?sessionSettings=1&cupSizes=1&packSizes=1&itemPhotos=1&recipeUnits=1&shoppingEdits=1&membership=${membership}&cursor=${cursor}${limit === undefined ? "" : `&limit=${limit}`}`,
    );

const Page = Schema.Struct({
  operations: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      kind: Schema.String,
      purchase: Schema.optional(Schema.String),
    }),
  ),
  cursor: Schema.Int,
  more: Schema.Boolean,
});
const page = (email: string, membership: string, cursor: number, limit?: number) =>
  pull(email, membership, cursor, limit).pipe(Effect.flatMap((reply) => decode(Page)(reply.body)));

/** Pulls until caught up, saving each page with its cursor like the client journal. */
const catchUp = (email: string, membership: string, limit?: number) => {
  const step = (state: {
    readonly cursor: number;
    readonly seen: ReadonlyArray<string>;
  }): Effect.Effect<typeof state> =>
    page(email, membership, state.cursor, limit).pipe(
      Effect.flatMap((result) => {
        const saved = {
          cursor: result.cursor,
          seen: [...state.seen, ...Arr.map(result.operations, (o) => o.id)],
        };
        return result.more ? step(saved) : Effect.succeed(saved);
      }),
    );
  return step;
};

test(
  "push commits before acknowledging and a retried batch has no further effect",
  run(
    Effect.gen(function* () {
      const milk = op(root, { kind: "add", item: "milk", name: "Milk", unit: "l", amount: 3 });
      const bread = op(root, { kind: "add", item: "bread", name: "Bread", unit: "", amount: null });
      const value1 = yield* push(rootEmail, root, [milk, bread]);
      expect(value1).toEqual({
        status: 200,
        body: { accepted: [milk.id, bread.id], duplicate: [], superseded: [] },
      });
      const value2 = yield* push(rootEmail, root, [milk, bread]);
      // The response was lost, so the client retries the same IDs.
      expect(value2.body).toEqual({
        accepted: [],
        duplicate: [milk.id, bread.id],
        superseded: [],
      });
      const value3 = yield* pull(anaEmail, ana, 0);
      expect(value3.body).toEqual({
        operations: [milk, bread],
        cursor: 2,
        more: false,
      });
      const value4 = yield* harness.sql("SELECT count(*)::int AS n FROM sync_operation");
      expect(value4).toEqual([{ n: 2 }]);
    }),
  ),
);

test(
  "an interrupted pull resumes from the saved cursor and both clients converge",
  run(
    Effect.gen(function* () {
      yield* Effect.forEach(
        Arr.range(0, 4),
        (i) =>
          Effect.all(
            [
              push(rootEmail, root, [
                op(root, { kind: "add", item: `r${i}`, name: `R${i}`, unit: "", amount: 1 }),
              ]),
              push(anaEmail, ana, [
                op(ana, { kind: "add", item: `a${i}`, name: `A${i}`, unit: "", amount: 1 }),
              ]),
            ],
            { concurrency: 1 },
          ),
        { concurrency: 1 },
      );
      const value5 = yield* page(anaEmail, ana, 0, 3);
      // A page that was never applied leaves the cursor untouched, so the next pull repeats it.
      expect(value5).toMatchObject({ cursor: 3, more: true });
      const b = yield* catchUp(anaEmail, ana, 3)({ cursor: 0, seen: [] });
      const a = yield* catchUp(rootEmail, root, 4)({ cursor: 0, seen: [] });
      expect(b.cursor).toBe(10);
      expect(a.seen).toEqual(b.seen);
      expect(Arr.dedupe(a.seen)).toHaveLength(10);
      // A restarted client keeps its cursor and receives only later changes.
      yield* push(rootEmail, root, [op(root, { kind: "remove", item: "r0", unit: "" })]);
      const value6 = yield* page(anaEmail, ana, b.cursor);
      expect(Arr.map(value6.operations, (o) => o.kind)).toEqual(["remove"]);
    }),
  ),
);

test(
  "independent purchases of one item stay distinct while undo and re-tick keep their IDs",
  run(
    Effect.gen(function* () {
      const buyA = op(root, {
        kind: "buy",
        item: "milk",
        unit: "l",
        amount: 1,
        purchase: "p-root",
      });
      const buyB = op(ana, { kind: "buy", item: "milk", unit: "l", amount: 1, purchase: "p-ana" });
      yield* push(rootEmail, root, [buyA]);
      yield* push(anaEmail, ana, [buyB]);
      const undo = op(root, { kind: "undo", purchase: "p-root" });
      const retick = op(root, {
        kind: "buy",
        item: "milk",
        unit: "l",
        amount: 1,
        purchase: "p-root-2",
      });
      yield* push(rootEmail, root, [undo, retick]);
      yield* push(rootEmail, root, [buyA, undo]);
      const result = yield* page(anaEmail, ana, 0);
      expect(Arr.map(result.operations, (o) => [o.kind, o.purchase])).toEqual([
        ["buy", "p-root"],
        ["buy", "p-ana"],
        ["undo", "p-root"],
        ["buy", "p-root-2"],
      ]);
    }),
  ),
);

test(
  "the first accepted resolution of a conflict wins",
  run(
    Effect.gen(function* () {
      const mine = op(root, { kind: "resolve", conflict: "milk-twice", choice: "shared" });
      const theirs = op(ana, { kind: "resolve", conflict: "milk-twice", choice: "separate" });
      const value7 = yield* push(rootEmail, root, [mine]);
      expect(value7.body).toMatchObject({ accepted: [mine.id] });
      const value8 = yield* push(anaEmail, ana, [theirs]);
      expect(value8.body).toEqual({
        accepted: [theirs.id],
        duplicate: [],
        superseded: [{ id: theirs.id, winner: mine.id }],
      });
      const value9 = yield* push(rootEmail, root, [mine]);
      expect(value9.body).toMatchObject({ duplicate: [mine.id] });
    }),
  ),
);

test(
  "invalid batches store nothing",
  run(
    Effect.gen(function* () {
      const good = op(root, { kind: "unit", unit: "balení" });
      const invalid = { status: 400, body: { error: "invalid" } };
      const batches = [
        [good, op(root, { kind: "add" })],
        [good, op(ana, { kind: "unit", unit: "balení" })],
        [good, { ...op(root, { kind: "unit", unit: "balení" }), v: 2 }],
        [op(root, { kind: "teleport" })],
      ];
      const replies = yield* Effect.forEach(batches, (batch) => push(rootEmail, root, batch), {
        concurrency: 1,
      });
      expect(replies).toEqual(Arr.map(batches, () => invalid));
      const value10 = yield* harness
        .as(rootEmail)
        .call("POST", "/api/sync/push", { membership: root });
      expect(value10.status).toBe(400);
      const value11 = yield* push(
        rootEmail,
        root,
        Arr.makeBy(501, () => good),
      );
      expect(value11.status).toBe(400);
      const value12 = yield* page(rootEmail, root, 0);
      expect(value12.operations).toEqual([]);
      const value13 = yield* pull(rootEmail, root, -1);
      expect(value13.status).toBe(400);
      const value14 = yield* pull(rootEmail, root, 0, 501);
      expect(value14.status).toBe(400);
    }),
  ),
);

test(
  "an operation ID owned by another membership rejects the whole batch",
  run(
    Effect.gen(function* () {
      const shared = op(root, { kind: "unit", unit: "balení" });
      yield* push(rootEmail, root, [shared]);
      const clash = yield* push(anaEmail, ana, [
        op(ana, { kind: "unit", unit: "balení" }),
        { ...shared, membership: ana },
      ]);
      expect(clash).toEqual({ status: 409, body: { error: "id-conflict", id: shared.id } });
      const value15 = yield* pull(rootEmail, root, 0);
      expect(value15.body).toMatchObject({ operations: [shared] });
    }),
  ),
);

test(
  "both endpoints reject a removed membership, including queued writes after readmission",
  run(
    Effect.gen(function* () {
      const queued = op(ana, { kind: "add", item: "tea", name: "Tea", unit: "", amount: 1 });
      yield* harness
        .as(rootEmail)
        .call("DELETE", `/api/household/members/${ana}?membership=${root}`);
      const revoked = { status: 403, body: { error: "membership-revoked" } };
      const value16 = yield* push(anaEmail, ana, [queued]);
      expect(value16).toEqual(revoked);
      const value17 = yield* pull(anaEmail, ana, 0);
      expect(value17).toEqual(revoked);
      yield* harness
        .as(rootEmail)
        .call("POST", "/api/household/invitations", { membership: root, email: anaEmail });
      const again = yield* harness.as(anaEmail).membership;
      const value18 = yield* push(anaEmail, ana, [queued]);
      expect(value18).toEqual({
        status: 403,
        body: { error: "membership-stale" },
      });
      const value19 = yield* push(anaEmail, again, [queued]);
      // The old operation cannot be smuggled into the new generation either.
      expect(value19.status).toBe(400);
      const value20 = yield* page(rootEmail, root, 0);
      expect(value20.operations).toEqual([]);
    }),
  ),
);

/** Server-sent events without the keep-alive comments. */
const events = (response: Response) =>
  Stream.fromReadableStream({
    evaluate: () => response.body ?? new ReadableStream(),
    onError: String,
  }).pipe(
    Stream.decodeText,
    Stream.splitLines,
    Stream.filter((line) => !(Str.isEmpty(line) || Str.startsWith(":")(line))),
    Stream.rechunk(1),
  );

test(
  "the event stream prompts pulls after commits and closes on revocation",
  run(
    Effect.gen(function* () {
      const response = yield* harness
        .as(anaEmail)
        .request("GET", `/api/sync/events?membership=${ana}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/event-stream");
      const lines = yield* events(response).pipe(Stream.toPull);
      const nextLine = lines.pipe(Effect.map(Arr.headNonEmpty));
      const pair = Effect.all([nextLine, nextLine], { concurrency: 1 });
      const opened = yield* pair;
      expect(opened).toEqual(["event: cursor", 'data: {"cursor":0}']);
      yield* push(rootEmail, root, [op(root, { kind: "unit", unit: "balení" })]);
      const committed = yield* pair;
      expect(committed).toEqual(["event: cursor", 'data: {"cursor":1}']);
      yield* harness
        .as(rootEmail)
        .call("DELETE", `/api/household/members/${ana}?membership=${root}`);
      const revocation = yield* pair;
      expect(revocation).toEqual(["event: revoked", `data: {"membership":"${ana}"}`]);
      const end = yield* Effect.option(lines);
      expect(end).toEqual(Option.none());
      const denied = yield* harness
        .as(anaEmail)
        .request("GET", `/api/sync/events?membership=${ana}`);
      expect(denied.status).toBe(403);
    }).pipe(Effect.scoped, Effect.orDie),
  ),
);

test(
  "ingredient photos travel with recipe lines and shopping edits between members",
  run(
    Effect.gen(function* () {
      const line = { item: "a", name: "Apple", amount: 1, unit: "", itemPhoto: "apple-1" };
      const edits = [
        op(root, { kind: "recipe", recipe: "pie", base: "", photo: "pie-1", ingredients: [line] }),
        op(root, { kind: "add", ...line }),
        op(root, {
          kind: "set",
          item: "a",
          amount: 1,
          unit: "",
          itemPhoto: "apple-2",
          photoOnly: true,
        }),
      ];
      expect((yield* push(rootEmail, root, edits)).status).toBe(200);
      const legacy = (cursor: number) =>
        harness
          .as(anaEmail)
          .call("GET", `/api/sync/pull?membership=${ana}&cursor=${cursor}&limit=1`);
      const beforeSet = yield* page(anaEmail, ana, 0, 2);
      for (const cursor of [0, beforeSet.cursor]) {
        const denied = yield* legacy(cursor);
        expect(denied.status).toBe(426);
        expect(denied.body).toEqual({
          _tag: "UpgradeRequired",
          minSupportedVersionCode: 1,
          minSupportedJsApiVersion: 2,
        });
      }
      expect((yield* pull(anaEmail, ana, beforeSet.cursor)).body).toMatchObject({
        operations: edits.slice(2),
      });
      expect((yield* pull(anaEmail, ana, 0)).body).toMatchObject({ operations: edits });
      const invalid = op(root, { kind: "add", ...line, itemPhoto: "a/b" });
      expect((yield* push(rootEmail, root, [invalid])).status).toBe(400);
    }),
  ),
);

test(
  "older readers stop before a unit, link or taste line and can resume after upgrading",
  run(
    Effect.gen(function* () {
      const edits = [
        op(root, { kind: "unit", unit: "konzerva" }),
        op(root, { kind: "link", from: "konzerva", to: "konzervy", fromAmount: 1, toAmount: 1 }),
        op(root, {
          kind: "recipe",
          recipe: "r",
          base: "",
          name: "Chilli",
          ingredients: [{ item: "s", name: "Sůl", unit: "", amount: null, toTaste: true }],
        }),
      ];
      expect((yield* push(rootEmail, root, edits)).status).toBe(200);
      let cursor = 0;
      for (const edit of edits) {
        const old = yield* harness
          .as(anaEmail)
          .call("GET", `/api/sync/pull?itemPhotos=1&membership=${ana}&cursor=${cursor}&limit=1`);
        expect(old.status).toBe(426);
        expect(old.body).toEqual({
          _tag: "UpgradeRequired",
          minSupportedVersionCode: 1,
          minSupportedJsApiVersion: 3,
        });
        const upgraded = yield* pull(anaEmail, ana, cursor, 1);
        expect(upgraded.body).toMatchObject({ operations: [edit] });
        cursor = (yield* decode(Page)(upgraded.body)).cursor;
      }
    }),
  ),
);

test(
  "API 3 can read ordinary pages but needs an upgrade for renames and unit-specific moves",
  run(
    Effect.gen(function* () {
      const row = { item: "milk", unit: "l", amount: 1 };
      const add = op(root, { kind: "add", ...row, name: "Mléko" });
      const edits = [
        op(root, { kind: "set", ...row, name: "Plnotučné mléko", photoOnly: true }),
        op(root, { kind: "move", item: row.item, unit: "l", index: 0 }),
        op(root, { kind: "move", item: row.item, unit: "", index: 0 }),
      ];
      expect((yield* push(rootEmail, root, [add, ...edits])).status).toBe(200);
      const legacy = (after: number) =>
        harness
          .as(anaEmail)
          .call(
            "GET",
            `/api/sync/pull?itemPhotos=1&recipeUnits=1&membership=${ana}&cursor=${after}&limit=1`,
          );
      const first = yield* legacy(0);
      expect(first.body).toMatchObject({ operations: [add] });
      let cursor = (yield* decode(Page)(first.body)).cursor;
      for (const edit of edits) {
        const denied = yield* legacy(cursor);
        expect(denied.status).toBe(426);
        expect(denied.body).toEqual({
          _tag: "UpgradeRequired",
          minSupportedVersionCode: 1,
          minSupportedJsApiVersion: 4,
        });
        const resumed = yield* pull(anaEmail, ana, cursor, 1);
        expect(resumed.body).toMatchObject({ operations: [edit] });
        cursor = (yield* decode(Page)(resumed.body)).cursor;
      }
    }),
  ),
);

test(
  "a legacy unmeasured buy left in an updated phone's outbox uploads with the edits behind it",
  run(
    Effect.gen(function* () {
      const legacyBuy = op(root, {
        kind: "buy",
        item: "bread",
        unit: "",
        amount: null,
        purchase: "p-legacy",
      });
      const queued = op(root, { kind: "add", item: "tea", name: "Tea", unit: "", amount: 1 });
      const pushed = yield* push(rootEmail, root, [legacyBuy, queued]);
      expect(pushed.status).toBe(200);
      expect(pushed.body).toMatchObject({ accepted: [legacyBuy.id, queued.id] });

      const badBuy = op(root, {
        kind: "buy",
        item: "bread",
        unit: "ks",
        amount: -1,
        purchase: "p-bad",
      });
      expect((yield* push(rootEmail, root, [badBuy])).status).toBe(400);

      const pulled = yield* pull(anaEmail, ana, 0);
      expect(pulled.status).toBe(200);
      expect(pulled.body).toMatchObject({ operations: [legacyBuy, queued], more: false });
    }),
  ),
);

test(
  "another shopper receives pack count and contents intact after a retry",
  run(
    Effect.gen(function* () {
      const legacyPull = (cursor: number) =>
        harness
          .as(anaEmail)
          .call(
            "GET",
            `/api/sync/pull?itemPhotos=1&recipeUnits=1&shoppingEdits=1&membership=${ana}&cursor=${cursor}&limit=1`,
          );
      const ordinary = op(root, {
        kind: "buy",
        item: "tea",
        unit: "balení",
        amount: 1,
        purchase: "unsized",
      });
      yield* push(rootEmail, root, [ordinary]);
      const purchase = op(root, {
        kind: "buy",
        item: "milk",
        purchase: "two-bottles",
        amount: 2,
        unit: "balení",
        pack: { amount: 750, unit: "ml" },
      });
      yield* push(rootEmail, root, [purchase]);
      yield* push(rootEmail, root, [purchase]);
      const earlier = yield* legacyPull(0);
      expect(earlier.body).toEqual({ operations: [ordinary], cursor: 1, more: true });
      const blocked = yield* legacyPull(1);
      expect(blocked).toEqual({
        status: 426,
        body: { _tag: "UpgradeRequired", minSupportedVersionCode: 1, minSupportedJsApiVersion: 8 },
      });
      const result = yield* pull(anaEmail, ana, 1);
      expect(result.body).toEqual({ operations: [purchase], cursor: 2, more: false });
      const cup = op(root, {
        kind: "buy",
        item: "cream",
        purchase: "one-cup",
        amount: 1,
        unit: "kelímek",
        pack: { amount: 200, unit: "ml" },
      });
      yield* push(rootEmail, root, [cup]);
      const oldReader = yield* harness
        .as(anaEmail)
        .call("GET", `/api/sync/pull?packSizes=1&membership=${ana}&cursor=2`);
      expect(oldReader).toEqual({
        status: 426,
        body: { _tag: "UpgradeRequired", minSupportedVersionCode: 1, minSupportedJsApiVersion: 9 },
      });
      const resumed = yield* pull(anaEmail, ana, 2);
      expect(resumed.body).toEqual({ operations: [cup], cursor: 3, more: false });
      const settings = op(root, {
        kind: "settings",
        activeIdleMinutes: 45,
        doneIdleMinutes: 15,
        routeGapMinutes: 30,
      });
      yield* push(rootEmail, root, [settings]);
      const manualShops = yield* harness
        .as(anaEmail)
        .call("GET", `/api/sync/pull?cupSizes=1&packSizes=1&membership=${ana}&cursor=3`);
      expect(manualShops).toEqual({
        status: 426,
        body: { _tag: "UpgradeRequired", minSupportedVersionCode: 1, minSupportedJsApiVersion: 10 },
      });
      const upgraded = yield* pull(anaEmail, ana, 3);
      expect(upgraded.body).toEqual({ operations: [settings], cursor: 4, more: false });
    }),
  ),
);

test(
  "pending retired operations queued before upgrade still drain cleanly alongside new edits",
  run(
    Effect.gen(function* () {
      const legacyJoin = op(root, { kind: "join" });
      const added = op(root, { kind: "add", item: "tea", name: "Čaj", unit: "ks", amount: 1 });
      const pushed = yield* push(rootEmail, root, [legacyJoin, added]);
      expect(pushed).toEqual({
        status: 200,
        body: { accepted: [legacyJoin.id, added.id], duplicate: [], superseded: [] },
      });
      const pulled = yield* page(anaEmail, ana, 0);
      expect(pulled.operations).toMatchObject([
        { id: legacyJoin.id, kind: "join" },
        { id: added.id, kind: "add" },
      ]);
    }),
  ),
);
