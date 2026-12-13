import { afterEach, beforeEach, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { decode, type Harness, run, startHarness } from "./harness";

let harness: Harness;
beforeEach(async () => {
  harness = await startHarness(" Root@Example.test ");
});
afterEach(() => harness.close());

const Member = Schema.Struct({
  membership: Schema.String,
  email: Schema.String,
  name: Schema.String,
  parent: Schema.NullOr(Schema.String),
  root: Schema.Boolean,
  removable: Schema.Boolean,
});
const Overview = Schema.Struct({
  me: Schema.String,
  members: Schema.Array(Member),
  requests: Schema.Array(
    Schema.Struct({ id: Schema.String, email: Schema.String, name: Schema.String }),
  ),
  invitations: Schema.Array(Schema.Struct({ email: Schema.String, inviter: Schema.String })),
});
const Decision = Schema.Struct({ decision: Schema.String, by: Schema.NullOr(Schema.String) });

const rootEmail = "root@example.test";
const membership = (email: string) => harness.as(email).membership;
const overview = (email: string, id: string) =>
  harness
    .as(email)
    .call("GET", `/api/household/members?membership=${id}`)
    .pipe(Effect.flatMap((reply) => decode(Overview)(reply.body)));
const invite = (email: string, id: string, address: string) =>
  harness.as(email).call("POST", "/api/household/invitations", { membership: id, email: address });
const decide = (email: string, id: string, request: string, decision: string) =>
  harness
    .as(email)
    .call("POST", `/api/household/requests/${request}`, { membership: id, decision });
const remove = (email: string, id: string, target: string) =>
  harness.as(email).call("DELETE", `/api/household/members/${target}?membership=${id}`);
const status = (email: string) =>
  harness
    .as(email)
    .call("GET", "/api/household")
    .pipe(Effect.map((reply) => reply.body));
const memberOf = (view: typeof Overview.Type, id: string) =>
  Effect.fromOption(Arr.findFirst(view.members, (member) => member.membership === id)).pipe(
    Effect.orDie,
  );

test(
  "signed-out callers see nothing",
  run(
    Effect.gen(function* () {
      const value1 = yield* harness.anonymous.call("GET", "/api/household");
      expect(value1).toEqual({
        status: 401,
        body: { status: "signed-out" },
      });
      const push = yield* harness.anonymous.call("POST", "/api/sync/push", {
        membership: "x",
        operations: [],
      });
      expect(push.status).toBe(401);
    }),
  ),
);

test(
  "the seeded email activates the root on first verified sign-in (A1)",
  run(
    Effect.gen(function* () {
      const first = yield* harness.as(rootEmail).call("GET", "/api/household");
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({
        status: "active",
        email: rootEmail,
        name: `Name ${rootEmail}`,
        root: true,
      });
      const root = yield* membership(rootEmail);
      expect(first.body).toMatchObject({ membership: root });
      const view = yield* overview(rootEmail, root);
      expect(view).toEqual({
        me: root,
        members: [
          {
            membership: root,
            email: rootEmail,
            name: `Name ${rootEmail}`,
            parent: null,
            root: true,
            removable: false,
          },
        ],
        requests: [],
        invitations: [],
      });
    }),
  ),
);

test(
  "an advance invitation admits a verified sign-in under the inviter (A1, H2)",
  run(
    Effect.gen(function* () {
      const root = yield* membership(rootEmail);
      const value2 = yield* invite(rootEmail, root, "  Ana@Example.test");
      expect(value2).toEqual({
        status: 201,
        body: { email: "ana@example.test", inviter: root },
      });
      const value3 = yield* invite(rootEmail, root, "ana@example.test");
      expect(value3).toEqual({
        status: 409,
        body: { error: "duplicate" },
      });
      const value4 = yield* invite(rootEmail, root, rootEmail);
      expect(value4.status).toBe(409);
      const value5 = yield* invite(rootEmail, root, "not an email");
      expect(value5.status).toBe(400);
      const value6 = yield* overview(rootEmail, root);
      expect(value6.invitations).toEqual([{ email: "ana@example.test", inviter: root }]);
      const ana = yield* membership("ana@example.test");
      const view = yield* overview("ana@example.test", ana);
      const value7 = yield* memberOf(view, ana);
      expect(value7).toMatchObject({
        parent: root,
        root: false,
        removable: false,
      });
      const value8 = yield* memberOf(view, root);
      expect(value8.removable).toBe(false);
      const value9 = yield* overview(rootEmail, root);
      const value10 = yield* memberOf(value9, ana);
      expect(value10.removable).toBe(true);
      expect(view.invitations).toEqual([]);
    }),
  ),
);

test(
  "an unapproved account and a stale membership fixture are denied",
  run(
    Effect.gen(function* () {
      const root = yield* membership(rootEmail);
      const stranger = harness.as("stranger@example.test");
      const value11 = yield* status("stranger@example.test");
      expect(value11).toEqual({ status: "waiting" });
      const value12 = yield* stranger.call("GET", `/api/household/members?membership=${root}`);
      expect(value12).toEqual({
        status: 403,
        body: { error: "not-a-member" },
      });
      const value13 = yield* stranger.call("GET", `/api/sync/pull?membership=${root}&cursor=0`);
      expect(value13).toEqual({
        status: 403,
        body: { error: "not-a-member" },
      });
      // A membership row from an earlier generation of the same person.
      yield* harness.sql(
        "INSERT INTO membership (id, email, parent_id, status) VALUES ('old', $1, $2, 'removed')",
        [rootEmail, root],
      );
      const value14 = yield* harness
        .as(rootEmail)
        .call("GET", "/api/sync/pull?membership=old&cursor=0");
      expect(value14).toEqual({
        status: 403,
        body: { error: "membership-stale" },
      });
    }),
  ),
);

test(
  "a request waits, then the first decision wins and others see it (A2–A4, H3)",
  run(
    Effect.gen(function* () {
      const root = yield* membership(rootEmail);
      yield* invite(rootEmail, root, "bo@example.test");
      const bo = yield* membership("bo@example.test");
      const value15 = yield* status("cy@example.test");
      expect(value15).toEqual({ status: "waiting" });
      const value16 = yield* overview(rootEmail, root);
      const [request] = value16.requests;
      expect(request).toEqual({
        id: expect.any(String),
        email: "cy@example.test",
        name: "Name cy@example.test",
      });
      const id = request?.id ?? "";
      const [first, second] = yield* Effect.all(
        [decide(rootEmail, root, id, "approve"), decide("bo@example.test", bo, id, "decline")],
        { concurrency: 2 },
      );
      const [winner, loser] = first.status === 200 ? [first, second] : [second, first];
      expect(winner.status).toBe(200);
      expect(loser).toEqual({ status: 409, body: winner.body });
      const outcome = yield* decode(Decision)(winner.body);
      const expected = { approve: "active", decline: "declined" }[outcome.decision];
      const value17 = yield* status("cy@example.test");
      expect(value17).toMatchObject({ status: expected });
      const value18 = yield* decide(rootEmail, root, id, "decline");
      expect(value18.status).toBe(409);
      const value19 = yield* decide(rootEmail, root, id, "nope");
      expect(value19.status).toBe(400);
      const value20 = yield* decide(rootEmail, root, "missing", "approve");
      expect(value20.status).toBe(404);
    }),
  ),
);

test(
  "an approved requester joins under the approver",
  run(
    Effect.gen(function* () {
      const root = yield* membership(rootEmail);
      yield* status("fay@example.test");
      const value21 = yield* overview(rootEmail, root);
      const [request] = value21.requests;
      const value22 = yield* decide(rootEmail, root, request?.id ?? "", "approve");
      expect(value22).toEqual({
        status: 200,
        body: { decision: "approve", by: root },
      });
      const fay = yield* membership("fay@example.test");
      const value23 = yield* overview("fay@example.test", fay);
      const value24 = yield* memberOf(value23, fay);
      expect(value24.parent).toBe(root);
    }),
  ),
);

test(
  "a decline sticks until an explicit invitation (A4, H4)",
  run(
    Effect.gen(function* () {
      const root = yield* membership(rootEmail);
      yield* status("dee@example.test");
      const value25 = yield* overview(rootEmail, root);
      const [request] = value25.requests;
      const value26 = yield* decide(rootEmail, root, request?.id ?? "", "decline");
      expect(value26).toEqual({
        status: 200,
        body: { decision: "decline", by: root },
      });
      const value27 = yield* status("dee@example.test");
      expect(value27).toEqual({ status: "declined" });
      const value28 = yield* status("dee@example.test");
      expect(value28).toEqual({ status: "declined" });
      const value29 = yield* overview(rootEmail, root);
      expect(value29.requests).toEqual([]);
      yield* invite(rootEmail, root, "dee@example.test");
      const value30 = yield* status("dee@example.test");
      expect(value30).toMatchObject({ status: "active" });
    }),
  ),
);

test(
  "an invitation supersedes a pending request",
  run(
    Effect.gen(function* () {
      const root = yield* membership(rootEmail);
      yield* status("eve@example.test");
      const value31 = yield* overview(rootEmail, root);
      const [request] = value31.requests;
      yield* invite(rootEmail, root, "eve@example.test");
      yield* membership("eve@example.test");
      const value32 = yield* decide(rootEmail, root, request?.id ?? "", "approve");
      expect(value32).toEqual({
        status: 409,
        body: { decision: "superseded", by: null },
      });
    }),
  ),
);

test(
  "removal follows ancestry, reparents children and cancels invitations (H5, H6)",
  run(
    Effect.gen(function* () {
      const root = yield* membership(rootEmail);
      yield* invite(rootEmail, root, "a@example.test");
      const a = yield* membership("a@example.test");
      yield* invite("a@example.test", a, "b@example.test");
      const b = yield* membership("b@example.test");
      yield* invite("b@example.test", b, "c@example.test");
      const c = yield* membership("c@example.test");
      yield* invite("b@example.test", b, "later@example.test");

      const forbidden = { status: 403, body: { error: "forbidden" } };
      const value33 = yield* remove("c@example.test", c, b);
      expect(value33).toEqual(forbidden);
      const value34 = yield* remove("b@example.test", b, b);
      expect(value34).toEqual(forbidden);
      const value35 = yield* remove("a@example.test", a, root);
      expect(value35).toEqual(forbidden);
      const value36 = yield* remove(rootEmail, root, "missing");
      expect(value36.status).toBe(404);
      const value37 = yield* remove(rootEmail, root, b);
      // The root is an indirect ancestor of b.
      expect(value37).toEqual({ status: 200, body: { removed: b } });
      const value38 = yield* remove("a@example.test", a, b);
      expect(value38).toEqual({
        status: 409,
        body: { error: "removed" },
      });

      const view = yield* overview(rootEmail, root);
      expect(Arr.map(view.members, (m) => [m.email, m.parent])).toEqual([
        [rootEmail, null],
        ["a@example.test", root],
        ["c@example.test", a],
      ]);
      expect(view.invitations).toEqual([]);
      const value39 = yield* status("later@example.test");
      expect(value39).toEqual({ status: "waiting" });

      const value40 = yield* status("b@example.test");
      // A removed person cannot request again and is not readmitted by an old request.
      expect(value40).toEqual({ status: "removed" });
      const revoked = yield* harness
        .as("b@example.test")
        .call("GET", `/api/sync/pull?membership=${b}&cursor=0`);
      expect(revoked.body).toEqual({ error: "membership-revoked" });
      const value41 = yield* overview(rootEmail, root);
      expect(Arr.map(value41.requests, (r) => r.email)).toEqual(["later@example.test"]);

      // Readmission needs a new invitation and starts a new generation under that inviter.
      yield* invite("c@example.test", c, "b@example.test");
      const again = yield* membership("b@example.test");
      expect(again).not.toBe(b);
      const value42 = yield* overview("b@example.test", again);
      const value43 = yield* memberOf(value42, again);
      expect(value43.parent).toBe(c);
      const old = yield* harness
        .as("b@example.test")
        .call("POST", "/api/sync/push", { membership: b, operations: [] });
      expect(old).toEqual({ status: 403, body: { error: "membership-stale" } });
    }),
  ),
);

test(
  "mutations require JSON and a membership",
  run(
    Effect.gen(function* () {
      const root = yield* membership(rootEmail);
      const form = yield* harness.as(rootEmail).request("POST", "/api/household/invitations", {
        body: new TextEncoder().encode(`membership=${root}&email=x@example.test`),
        type: "application/x-www-form-urlencoded",
      });
      expect(form.status).toBe(400);
      const value44 = yield* harness.as(rootEmail).call("GET", "/api/household/members");
      expect(value44.status).toBe(400);
    }),
  ),
);
