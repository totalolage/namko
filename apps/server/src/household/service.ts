import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as SqlClient from "effect/sql/SqlClient";
import type { Viewer } from "../auth/identity";
import { bindTo } from "../context";
import { ApiError, forbidden, invalid, membershipError, notFound } from "../http/errors";
import { SyncSignalJson, syncChannel } from "../sync/signal";
import { admission, canRemove, normalizeEmail, type RequestState, type Tree } from "./policy";

// Household decisions take this lock exclusively. Sync and photo writes take it shared.
export const householdLock = 7_311_001;

type Status =
  | {
      readonly status: "active";
      readonly membership: string;
      readonly email: string;
      readonly name: string;
      readonly root: boolean;
    }
  | { readonly status: "waiting" | "declined" | "removed" };

interface MemberRow {
  readonly id: string;
  readonly email: string;
  readonly name: string | null;
  readonly parent_id: string | null;
  readonly root: boolean;
}

interface RequestRow {
  readonly email: string;
  readonly user_id: string | null;
  readonly status: RequestState;
  readonly decided_by: string | null;
}

const encodeSignal = Schema.encodeEffect(SyncSignalJson);
const emailOf = (viewer: Viewer) => Str.toLowerCase(viewer.email);
const outcomes = { approved: "approve", declined: "decline" } as const;
const earlierDecision = (status: RequestState) =>
  status === "approved" || status === "declined" ? outcomes[status] : "superseded";

type Services = SqlClient.SqlClient | SecureRandom.SecureRandom;

const lock = Effect.flatMap(
  SqlClient.SqlClient,
  (sql) => sql`SELECT pg_advisory_xact_lock(${householdLock})`,
);

/** Runs a household decision alone: one transaction under the exclusive household lock. */
const serialized = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(Effect.andThen(lock, effect)));

const uuid = Effect.flatMap(SecureRandom.SecureRandom, (random) => random.uuidV4());

const activeFor = Effect.fn("Household.activeFor")(function* (email: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<MemberRow>`SELECT m.id, m.email, u.name, m.parent_id, m.root
    FROM membership m LEFT JOIN "user" u ON u.id = m.user_id
    WHERE m.email = ${email} AND m.status = 'active'`;
  return rows[0];
});

/** Resolves the caller's current membership and checks the generation they claim. */
const requireMember = Effect.fn("Household.requireMember")(function* (
  viewer: Viewer,
  membership: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const email = emailOf(viewer);
  const current = yield* activeFor(email);
  if (current?.id === membership) return current;
  if (current !== undefined) return yield* membershipError("membership-stale");
  const held = yield* sql`SELECT 1 FROM membership WHERE id = ${membership} AND email = ${email}`;
  return yield* membershipError(held.length > 0 ? "membership-revoked" : "not-a-member");
});

const admit = Effect.fn("Household.admit")(function* (viewer: Viewer, parent: string | null) {
  const sql = yield* SqlClient.SqlClient;
  const email = emailOf(viewer);
  const id = yield* uuid;
  yield* sql`INSERT INTO membership (id, email, user_id, parent_id, root)
    VALUES (${id}, ${email}, ${viewer.userId}, ${parent}, ${parent === null})`;
  yield* sql`UPDATE access_request SET status = 'superseded', decided_at = now()
    WHERE email = ${email} AND status = 'pending'`;
  return id;
});

const activeStatus = (row: MemberRow, viewer: Viewer): Status => ({
  status: "active",
  membership: row.id,
  email: row.email,
  name: row.name ?? viewer.name,
  root: row.root,
});

const admissionFor = Effect.fn("Household.admissionFor")(function* (viewer: Viewer) {
  const sql = yield* SqlClient.SqlClient;
  const email = emailOf(viewer);
  const seed = yield* sql<{ email: string }>`SELECT email FROM household_seed`;
  const root = yield* sql`SELECT 1 FROM membership WHERE root`;
  const invitation = yield* sql<{ id: string; inviter_id: string }>`SELECT id, inviter_id
    FROM invitation WHERE email = ${email} AND status = 'open'`;
  const removed =
    yield* sql`SELECT 1 FROM membership WHERE email = ${email} AND status = 'removed'`;
  const request = yield* sql<{ status: RequestState }>`
    SELECT status FROM access_request WHERE email = ${email}`;
  const decision = admission({
    active: false,
    seeded: Arr.some(seed, (row) => Str.toLowerCase(Str.trim(row.email)) === email),
    rootExists: root.length > 0,
    invited: invitation.length > 0,
    removed: removed.length > 0,
    request: request[0]?.status ?? "none",
  });
  return { decision, invitation: invitation[0] };
});

/** Applies the admission rules to someone without an active membership. */
const admitOrRefuse = Effect.fn("Household.admitOrRefuse")(function* (viewer: Viewer) {
  const sql = yield* SqlClient.SqlClient;
  const email = emailOf(viewer);
  const { decision, invitation } = yield* admissionFor(viewer);
  if (decision === "declined" || decision === "removed") return { status: decision } as const;
  if (decision === "request") {
    const id = yield* uuid;
    yield* sql`INSERT INTO access_request (id, email, user_id) VALUES (${id}, ${email}, ${viewer.userId})`;
    return { status: "waiting" } as const;
  }
  if (decision === "activate-root") yield* admit(viewer, null);
  if (decision === "accept-invitation" && invitation !== undefined) {
    const id = yield* admit(viewer, invitation.inviter_id);
    yield* sql`UPDATE invitation SET status = 'used', used_by = ${id} WHERE id = ${invitation.id}`;
  }
  const admitted = yield* activeFor(email);
  return admitted === undefined ? ({ status: "waiting" } as const) : activeStatus(admitted, viewer);
});

/** Admits the caller when the rules allow it. Runs once per sign-in check, serialized. */
const statusOf = Effect.fn("Household.status")(function* (viewer: Viewer) {
  return yield* serialized(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const active = yield* activeFor(emailOf(viewer));
      if (active === undefined) return yield* admitOrRefuse(viewer);
      yield* sql`UPDATE membership SET user_id = ${viewer.userId} WHERE id = ${active.id}`;
      return activeStatus(active, viewer);
    }),
  );
});

const activeTree = Effect.flatMap(
  SqlClient.SqlClient,
  (sql) => sql<MemberRow>`SELECT m.id, m.email, u.name, m.parent_id, m.root
    FROM membership m LEFT JOIN "user" u ON u.id = m.user_id
    WHERE m.status = 'active' ORDER BY m.created_at, m.id`,
);
const treeOf = (rows: ReadonlyArray<MemberRow>): Tree =>
  new Map(Arr.map(rows, (row) => [row.id, row.parent_id] as const));

const overview = Effect.fn("Household.overview")(function* (viewer: Viewer, membership: string) {
  const sql = yield* SqlClient.SqlClient;
  const me = yield* requireMember(viewer, membership);
  const members = yield* activeTree;
  const tree = treeOf(members);
  const requests = yield* sql<{ id: string; email: string; name: string | null }>`
    SELECT r.id, r.email, u.name FROM access_request r LEFT JOIN "user" u ON u.id = r.user_id
    WHERE r.status = 'pending' ORDER BY r.created_at, r.id`;
  const invitations = yield* sql<{ email: string; inviter: string }>`
    SELECT email, inviter_id AS inviter FROM invitation
    WHERE status = 'open' ORDER BY created_at, id`;
  return {
    me: me.id,
    members: Arr.map(members, (row) => ({
      membership: row.id,
      email: row.email,
      name: row.name ?? row.email,
      parent: row.parent_id,
      root: row.root,
      removable: canRemove({ tree, actor: me.id, target: row.id }),
    })),
    requests: Arr.map(requests, (row) => ({
      id: row.id,
      email: row.email,
      name: row.name ?? row.email,
    })),
    invitations: Arr.map(invitations, (row) => ({ email: row.email, inviter: row.inviter })),
  };
});

const invite = Effect.fn("Household.invite")(function* (
  viewer: Viewer,
  membership: string,
  address: string,
) {
  const email = normalizeEmail(address);
  if (email === undefined) return yield* invalid;
  const id = yield* uuid;
  return yield* serialized(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const me = yield* requireMember(viewer, membership);
      const member = yield* activeFor(email);
      const open = yield* sql`SELECT 1 FROM invitation WHERE email = ${email} AND status = 'open'`;
      if (member !== undefined || open.length > 0)
        return yield* ApiError.make({ status: 409, body: { error: "duplicate" } });
      yield* sql`INSERT INTO invitation (id, email, inviter_id) VALUES (${id}, ${email}, ${me.id})`;
      return { email, inviter: me.id };
    }),
  );
});

interface Decision {
  readonly membership: string;
  readonly request: string;
  readonly decision: "approve" | "decline";
}

/** Records a decision on a pending request. Approval admits the person under the decider. */
const applyDecision = Effect.fn("Household.applyDecision")(function* (
  decision: Decision,
  decider: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<RequestRow>`SELECT email, user_id, status, decided_by
    FROM access_request WHERE id = ${decision.request}`;
  if (row === undefined) return yield* notFound;
  if (row.status !== "pending") {
    return yield* ApiError.make({
      status: 409,
      body: { decision: earlierDecision(row.status), by: row.decided_by },
    });
  }
  if (decision.decision === "approve") {
    const id = yield* uuid;
    yield* sql`INSERT INTO membership (id, email, user_id, parent_id)
      VALUES (${id}, ${row.email}, ${row.user_id}, ${decider})`;
  }
  const next = decision.decision === "approve" ? "approved" : "declined";
  yield* sql`UPDATE access_request SET status = ${next}, decided_by = ${decider}, decided_at = now()
    WHERE id = ${decision.request}`;
  return { decision: decision.decision, by: decider };
});

/** The first decision the server commits wins. Later deciders see its outcome. */
const decide = Effect.fn("Household.decide")(function* (viewer: Viewer, decision: Decision) {
  return yield* serialized(
    requireMember(viewer, decision.membership).pipe(
      Effect.flatMap((me) => applyDecision(decision, me.id)),
    ),
  );
});

/** Removes a descendant, reparents its children and cancels its open invitations. */
const removeMember = Effect.fn("Household.removeMember")(function* (actor: string, target: string) {
  const sql = yield* SqlClient.SqlClient;
  const payload = yield* encodeSignal({ revoked: target }).pipe(Effect.orDie);
  const [row] = yield* sql<{ status: string; parent_id: string | null }>`
    SELECT status, parent_id FROM membership WHERE id = ${target}`;
  if (row === undefined) return yield* notFound;
  if (row.status !== "active")
    return yield* ApiError.make({ status: 409, body: { error: "removed" } });
  const members = yield* activeTree;
  if (!canRemove({ tree: treeOf(members), actor, target })) return yield* forbidden;
  yield* sql`UPDATE membership SET status = 'removed', removed_at = now() WHERE id = ${target}`;
  yield* sql`UPDATE membership SET parent_id = ${row.parent_id}
    WHERE parent_id = ${target} AND status = 'active'`;
  yield* sql`UPDATE invitation SET status = 'cancelled'
    WHERE inviter_id = ${target} AND status = 'open'`;
  yield* sql`SELECT pg_notify(${syncChannel}, ${payload})`;
  return { removed: target };
});

const remove = Effect.fn("Household.remove")(function* (
  viewer: Viewer,
  membership: string,
  target: string,
) {
  return yield* serialized(
    requireMember(viewer, membership).pipe(Effect.flatMap((me) => removeMember(me.id, target))),
  );
});

const current = (viewer: Viewer) => activeFor(emailOf(viewer));

const make = Effect.map(Effect.context<Services>(), (context) => {
  const bind = bindTo(context);
  return {
    status: bind(statusOf),
    overview: bind(overview),
    invite: bind(invite),
    decide: bind(decide),
    remove: bind(remove),
    requireMember: bind(requireMember),
    current: bind(current),
  } as const;
});

export class Household extends Context.Service<Household, Effect.Success<typeof make>>()(
  "@namko/server/household/service/Household",
) {
  static readonly layer = Layer.effect(Household, make);
}
