import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import {
  type Buy,
  type Decisions,
  type Ingredient,
  learning,
  parts,
  type Row,
  sizes,
} from "./history";
import { planning } from "./meals";
import type { Operation } from "./operations";
import { type Quantities, quantities, rounded } from "./units";

export type { Buy, Row } from "./history";
export { type KitchenNeed, kitchenNeeds, type Recipe, type RecipePick } from "./meals";

interface SessionSettings {
  readonly activeIdleMinutes: number;
  readonly doneIdleMinutes: number;
  readonly routeGapMinutes: number;
}

const defaultSessionSettings: SessionSettings = {
  activeIdleMinutes: 60,
  doneIdleMinutes: 20,
  routeGapMinutes: 40,
};

const MINUTE = 60_000;

function decisions(ops: readonly Operation[]): Decisions {
  const choices = new Map<string, string>();
  for (const op of ops)
    if (op.kind === "resolve" && !choices.has(op.conflict)) choices.set(op.conflict, op.choice);
  return { choices, conflicts: [], knows: knowledge(ops) };
}

// `seen` lists only the newest known operations, so follow it back through theirs.
function knowledge(ops: readonly Operation[]) {
  const byId = new Map(Arr.map(ops, (op) => [op.id, op]));
  return (later: Operation, id: string) => {
    const reached = new Set(later.seen);
    for (const known of reached) {
      if (known === id) return true;
      for (const earlier of byId.get(known)?.seen ?? []) reached.add(earlier);
    }
    return false;
  };
}

function canonical(ops: readonly Operation[]) {
  const links = new Map<string, string>();
  function root(item: string) {
    let id = item;
    while (links.has(id)) id = links.get(id) ?? id;
    return id;
  }
  for (const op of ops)
    if (op.kind === "merge" && root(op.item) !== root(op.into))
      links.set(root(op.item), root(op.into));
  return root;
}

function catalogOf(ops: Operation[], root: (item: string) => string) {
  const catalog = new Map<string, string>();
  function register(i: Ingredient) {
    const itemId = root(i.item);
    if (itemId === i.item || !catalog.has(itemId)) catalog.set(itemId, i.name);
  }
  for (const op of ops) {
    if (op.kind === "add" || op.kind === "check") register(op);
    if (op.kind === "recipe") for (const ingredient of op.ingredients ?? []) register(ingredient);
  }
  return catalog;
}

// Only explicit replacements compete, in the same stable order as other edits.
function photosOf(ops: Operation[], root: (item: string) => string) {
  const photos = new Map<string, string>();
  for (const op of ops) {
    if ((op.kind === "add" || op.kind === "set") && op.itemPhoto !== undefined)
      photos.set(op.item, op.itemPhoto);
    if (op.kind === "recipe")
      for (const line of op.ingredients ?? [])
        if (line.itemPhoto !== undefined) photos.set(root(line.item), line.itemPhoto);
  }
  return photos;
}

function duplicateBuy(active: readonly Buy[], op: Buy, knows: Decisions["knows"]) {
  return Option.getOrUndefined(
    Arr.findFirst(
      active,
      (b) =>
        b.trip === op.trip &&
        b.item === op.item &&
        b.unit === op.unit &&
        (b.membership !== op.membership || op.seen !== undefined) &&
        !knows(op, b.id) &&
        !knows(b, op.id),
    ),
  );
}

function duplicateConflictId(a: string, b: string) {
  return parts(["buy", ...[a, b].sort((x, y) => (x < y ? -1 : 1))]);
}

function historyOf(ops: Operation[], review: Decisions) {
  const undone = new Set(Arr.flatMap(ops, (o) => (o.kind === "undo" ? [o.purchase] : [])));
  const active = new Map<string, Buy>();
  for (const op of ops) {
    if (op.kind !== "buy" || undone.has(op.purchase) || active.has(op.purchase)) continue;
    const other = duplicateBuy([...active.values()], op, review.knows);
    if (other !== undefined) {
      const id = duplicateConflictId(op.purchase, other.purchase);
      const choice = review.choices.get(id);
      if (choice === "Jeden nákup") continue;
      if (choice === undefined)
        review.conflicts.push({
          id,
          description: "Koupili jste totéž?",
          choices: ["Jeden nákup", "Oba nákupy"],
        });
    }
    active.set(op.purchase, op);
  }
  return [...active.values()];
}

function edit(
  q: Quantities,
  needs: Map<string, Ingredient>,
  op: Operation,
  catalog: Map<string, string>,
) {
  if (op.kind === "remove" || (op.kind === "check" && op.amount === 0)) {
    needs.delete(q.key(op));
    return;
  }
  if (op.kind !== "add" && op.kind !== "set" && op.kind !== "check") return;
  const { item } = op;
  const old = needs.get(q.key(op));
  if (op.kind === "check" && op.expected === null && old !== undefined) return;
  const unit = op.kind === "add" ? (old?.unit ?? op.unit) : op.unit;
  const amount =
    op.kind === "add" && old?.amount !== undefined && old.amount !== null
      ? rounded(old.amount + ((op.amount ?? 0) * q.scale(op)) / q.scale({ item, unit }))
      : op.amount;
  needs.set(q.key(op), { item, unit, amount, name: catalog.get(item) ?? item });
}

function rowOf(
  q: Quantities,
  need: Ingredient,
  buys: Buy[],
  trip: number,
  measuredKeys: ReadonlySet<string>,
): Row {
  const relevant =
    need.amount === null
      ? Arr.filter(
          buys,
          (b) => b.item === need.item && !measuredKeys.has(q.key(b)) && b.trip <= trip,
        )
      : Arr.filter(buys, (b) => q.key(b) === q.key(need) && b.trip <= trip);
  const history =
    need.amount === null ? relevant : Arr.map(relevant, (b) => q.inUnit(b, need.unit));
  const current = Arr.filter(history, (b) => b.trip === trip);
  const bought = Arr.reduce(current, 0, (sum, b) => sum + (b.amount ?? 0));
  const due = need.amount === null ? null : Math.max(0, Number((need.amount - bought).toFixed(9)));
  return { ...need, due, done: due === null ? current.length > 0 : due === 0, ...sizes(history) };
}

function move(rows: Row[], op: Operation) {
  if (op.kind !== "move") return;
  const index = Option.getOrElse(
    Arr.findFirstIndex(
      rows,
      (r) => r.item === op.item && (op.unit === undefined || r.unit === op.unit),
    ),
    () => -1,
  );
  if (index < 0) return;
  const [row] = rows.splice(index, 1);
  if (row !== undefined) rows.splice(Math.max(0, op.index), 0, row);
}

function carry(q: Quantities, rows: Row[]) {
  const needs = new Map<string, Ingredient>();
  for (const row of rows) if (!row.done) needs.set(q.key(row), { ...row, amount: row.due });
  return needs;
}

type Addition = Extract<Operation, { kind: "add" }>;
function overlaps(
  q: Quantities,
  op: Addition,
  additions: Map<string, Addition>,
  review: Decisions,
) {
  const previous = additions.get(q.key(op));
  additions.set(q.key(op), op);
  if (
    previous === undefined ||
    op.seen === undefined ||
    review.knows(op, previous.id) ||
    review.knows(previous, op.id)
  )
    return false;
  const id = parts(["overlap", previous.id, op.id]);
  const choice = review.choices.get(id);
  if (choice === undefined)
    review.conflicts.push({ id, description: op.name, choices: ["Sečíst", "Pouze jednou"] });
  return choice === "Pouze jednou";
}

function reconcile(
  q: Quantities,
  op: Extract<Operation, { kind: "set" }>,
  purchases: Buy[],
  review: Decisions,
  catalog: Map<string, string>,
) {
  const late = Arr.filter(
    purchases,
    (b) =>
      b.trip === op.trip - 1 &&
      q.key(b) === q.key(op) &&
      op.seen !== undefined &&
      !review.knows(op, b.id),
  );
  if (late.length === 0) return op;
  const id = parts(["carry", op.id]);
  const choice = review.choices.get(id);
  if (choice === undefined)
    review.conflicts.push({
      id,
      description: catalog.get(op.item) ?? op.item,
      choices: ["Ponechat", "Odečíst nákup"],
    });
  if (choice !== "Odečíst nákup" || op.amount === null) return op;
  const bought = Arr.reduce(
    late,
    0,
    (sum, b) => sum + ((b.amount ?? 0) * q.scale(b)) / q.scale(op),
  );
  return { ...op, amount: Math.max(0, rounded(op.amount - bought)) };
}

type Timeline = ReturnType<typeof quantities>;

function rekeyNeeds(q: Quantities, needs: Map<string, Ingredient>) {
  const before = [...needs.values()];
  needs.clear();
  for (const i of before) {
    const old = needs.get(q.key(i));
    if (old === undefined || old.amount === null) needs.set(q.key(i), i);
    else
      needs.set(q.key(i), {
        ...old,
        amount: rounded(old.amount + q.convert(i, i.amount ?? 0, old.unit)),
      });
  }
}

function rowsFor(q: Quantities, needs: Map<string, Ingredient>, buys: Buy[], trip: number) {
  const measuredKeys = new Set(
    Arr.flatMap([...needs.values()], (n) => (n.amount === null ? [] : [q.key(n)])),
  );
  return Arr.map([...needs.values()], (n) => rowOf(q, n, buys, trip, measuredKeys));
}

function idleExpired(input: {
  readonly lastBuyAt: number | undefined;
  readonly nextAt: number;
  readonly rows: readonly Row[];
  readonly settings: SessionSettings;
}) {
  if (input.lastBuyAt === undefined) return false;
  const allDone = Arr.every(input.rows, (r) => r.done);
  const minutes = allDone ? input.settings.doneIdleMinutes : input.settings.activeIdleMinutes;
  return input.nextAt - input.lastBuyAt >= minutes * MINUTE;
}

function legacyFinished(
  op: Extract<Operation, { kind: "finish" }>,
  joined: ReadonlySet<string>,
  finished: ReadonlySet<string>,
  sessionOps: readonly Operation[],
) {
  if (!joined.has(op.membership)) return false;
  if (op.everyone) return true;
  if (op.seen === undefined) return finished.size === joined.size;
  const observed = new Set(
    Arr.flatMap(sessionOps, (e) =>
      (e.kind === "join" || e.kind === "buy") && op.seen?.includes(e.id) === true
        ? [e.membership]
        : [],
    ),
  );
  return observed.has(op.membership) && Arr.every([...observed], (m) => finished.has(m));
}

interface SessionCursor {
  q: Quantities;
  needs: Map<string, Ingredient>;
  additions: Map<string, Addition>;
  buys: Buy[];
  allBuys: Buy[];
  ops: Operation[];
  joined: Set<string>;
  finished: Set<string>;
  legacyClosed: boolean;
  legacyTrip: number | undefined;
  lastBuyAt: number | undefined;
  session: number;
  /** In effect since the last change. A change never reopens or reseals an earlier session. */
  settings: SessionSettings;
  /** The route gap each sealed session ended with. */
  routeGaps: Map<number, number>;
}

function isCollapsedDuplicate(buys: readonly Buy[], buy: Buy, review: Decisions) {
  const other = duplicateBuy(buys, buy, review.knows);
  if (other === undefined) return false;
  return review.choices.get(duplicateConflictId(buy.purchase, other.purchase)) === "Jeden nákup";
}

function applySessionEdit(
  cursor: SessionCursor,
  stamped: Operation,
  deps: {
    readonly catalog: Map<string, string>;
    readonly review: Decisions;
  },
) {
  const silent: Decisions = { ...deps.review, conflicts: [] };
  if (
    stamped.kind === "add" &&
    stamped.trip > 0 &&
    overlaps(cursor.q, stamped, cursor.additions, silent)
  )
    return;
  if (stamped.kind === "set" && stamped.photoOnly === true) return;
  const resolved =
    stamped.kind === "set"
      ? reconcile(cursor.q, stamped, cursor.allBuys, silent, deps.catalog)
      : stamped;
  edit(cursor.q, cursor.needs, resolved, deps.catalog);
}

function advanceSessionOp(
  cursor: SessionCursor,
  op: Operation,
  stamped: Operation,
  deps: {
    readonly timeline: Timeline;
    readonly catalog: Map<string, string>;
    readonly undone: ReadonlySet<string>;
    readonly seenPurchases: Set<string>;
    readonly review: Decisions;
  },
) {
  cursor.ops.push(stamped);
  if (op.kind === "link") {
    cursor.q = deps.timeline.advance();
    rekeyNeeds(cursor.q, cursor.needs);
    return;
  }
  if (op.kind === "settings") {
    const { activeIdleMinutes, doneIdleMinutes, routeGapMinutes } = op;
    cursor.settings = { activeIdleMinutes, doneIdleMinutes, routeGapMinutes };
    return;
  }
  if (op.kind === "join") {
    cursor.joined.add(op.membership);
    return;
  }
  if (op.kind === "buy") {
    cursor.joined.add(op.membership);
    if (deps.undone.has(op.purchase) || deps.seenPurchases.has(op.purchase)) return;
    const candidate: Buy = { ...op, trip: cursor.session };
    if (isCollapsedDuplicate(cursor.buys, candidate, deps.review)) return;
    deps.seenPurchases.add(op.purchase);
    cursor.buys.push(candidate);
    cursor.allBuys.push(candidate);
    cursor.lastBuyAt = op.at;
    return;
  }
  if (op.kind === "finish") {
    if (cursor.joined.has(op.membership)) cursor.finished.add(op.membership);
    if (legacyFinished(op, cursor.joined, cursor.finished, cursor.ops)) {
      cursor.legacyClosed = true;
      cursor.legacyTrip = op.trip;
    }
    return;
  }
  applySessionEdit(cursor, stamped, deps);
}

function sealSession(cursor: SessionCursor) {
  cursor.needs = carry(cursor.q, rowsFor(cursor.q, cursor.needs, cursor.buys, cursor.session));
  cursor.routeGaps.set(cursor.session, cursor.settings.routeGapMinutes * MINUTE);
  cursor.session++;
  cursor.additions = new Map();
  cursor.buys = [];
  cursor.ops = [];
  cursor.joined = new Set();
  cursor.finished = new Set();
  cursor.legacyClosed = false;
  cursor.legacyTrip = undefined;
  cursor.lastBuyAt = undefined;
}

function shouldSealBefore(cursor: SessionCursor, nextAt: number, legacyAdvance: boolean) {
  if (legacyAdvance) return true;
  if (cursor.lastBuyAt === undefined) return false;
  const rows = rowsFor(cursor.q, cursor.needs, cursor.buys, cursor.session);
  return idleExpired({ lastBuyAt: cursor.lastBuyAt, nextAt, rows, settings: cursor.settings });
}

function sessionize(input: {
  readonly ops: readonly Operation[];
  readonly root: (item: string) => string;
  readonly catalog: Map<string, string>;
  readonly review: Decisions;
  readonly now: number;
}) {
  const { ops, root, catalog, review, now } = input;
  const undone = new Set(Arr.flatMap(ops, (o) => (o.kind === "undo" ? [o.purchase] : [])));
  const timeline = quantities({ ops, root });
  const cursor: SessionCursor = {
    q: timeline.initial,
    needs: new Map(),
    additions: new Map(),
    buys: [],
    allBuys: [],
    ops: [],
    joined: new Set(),
    finished: new Set(),
    legacyClosed: false,
    legacyTrip: undefined,
    lastBuyAt: undefined,
    session: 0,
    settings: defaultSessionSettings,
    routeGaps: new Map(),
  };
  const seenPurchases = new Set<string>();
  const assigned: Operation[] = [];

  for (const op of ops) {
    const legacyAdvance =
      cursor.legacyClosed && cursor.legacyTrip !== undefined && op.trip > cursor.legacyTrip;
    if (shouldSealBefore(cursor, op.at, legacyAdvance)) sealSession(cursor);
    const stamped = { ...op, trip: cursor.session };
    assigned.push(stamped);
    advanceSessionOp(cursor, op, stamped, { timeline, catalog, undone, seenPurchases, review });
  }

  if (shouldSealBefore(cursor, now, cursor.legacyClosed)) sealSession(cursor);
  const { session: currentSession, settings, routeGaps } = cursor;
  return { ops: assigned, currentSession, settings, routeGaps };
}

function applyEdits(
  timeline: Timeline,
  initial: Quantities,
  events: Operation[],
  needs: Map<string, Ingredient>,
  catalog: Map<string, string>,
  purchases: Buy[],
  review: Decisions,
) {
  let q = initial;
  const additions = new Map<string, Addition>();
  for (const op of events) {
    if (op.kind === "link") {
      q = timeline.advance();
      rekeyNeeds(q, needs);
      continue;
    }
    if (op.kind === "add" && op.trip > 0 && overlaps(q, op, additions, review)) continue;
    if (op.kind === "set" && op.photoOnly === true) continue;
    edit(q, needs, op.kind === "set" ? reconcile(q, op, purchases, review, catalog) : op, catalog);
  }
  return q;
}

function shopping(input: {
  readonly timeline: Timeline;
  readonly ops: Operation[];
  readonly catalog: Map<string, string>;
  readonly purchases: Buy[];
  readonly review: Decisions;
  readonly currentSession: number;
  readonly routeGaps: ReadonlyMap<number, number>;
}) {
  const { timeline, ops, catalog, purchases, review, currentSession, routeGaps } = input;
  let q = timeline.initial;
  let needs = new Map<string, Ingredient>();
  const trips = new Map<number, Row[]>();
  for (let trip = 0; trip <= currentSession; trip++) {
    const events = Arr.filter(ops, (o) => o.trip === trip);
    q = applyEdits(timeline, q, events, needs, catalog, purchases, review);
    const rows = learning.arrange(
      rowsFor(q, needs, purchases, trip),
      learning.route(purchases, trip, routeGaps),
    );
    // Carry the learned order, never this session’s manual rearrangement.
    const beforeMoves = rows.slice();
    for (const op of events) move(rows, op);
    trips.set(trip, rows);
    if (trip === currentSession) {
      const activeShoppers = [
        ...new Set(Arr.flatMap(purchases, (b) => (b.trip === trip ? [b.membership] : []))),
      ];
      return { trip, rows, trips, activeShoppers };
    }
    needs = carry(q, beforeMoves);
  }
  const empty: string[] = [];
  return { trip: currentSession, rows: [], trips, activeShoppers: empty };
}

export function project(operations: readonly Operation[]) {
  return projectAt(DateTime.toEpochMillis(DateTime.nowUnsafe()))(operations);
}

function sessionsOf(operations: readonly Operation[], now: number) {
  const review = decisions(operations);
  const unique = [...new Map(Arr.map(operations, (o) => [o.id, o])).values()];
  const root = canonical(unique);
  const catalog = catalogOf(unique, root);
  const ordered = unique.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const normalized = Arr.map(ordered, (o) => ("item" in o ? { ...o, item: root(o.item) } : o));
  // Explicit household names outrank cached labels on additions and recipe lines.
  for (const op of normalized) {
    if (op.kind === "set" && op.name !== undefined) catalog.set(op.item, op.name);
  }
  const sessions = sessionize({ ops: normalized, root, catalog, review, now });
  return { ...sessions, review, root, catalog };
}

/** Every operation with its derived session, which can differ from the trip it was stored with. */
export const sessionsAt = (now: number) => (operations: readonly Operation[]) => {
  const { ops, currentSession } = sessionsOf(operations, now);
  return { operations: ops, trip: currentSession };
};

export const projectAt = (now: number) => (operations: readonly Operation[]) => {
  const sessions = sessionsOf(operations, now);
  const { ops, currentSession, settings, routeGaps, review, root, catalog } = sessions;
  const timeline = quantities({ ops, root });
  const q = timeline.current;
  const purchases = historyOf(ops, review);
  const shop = shopping({ timeline, ops, catalog, purchases, review, currentSession, routeGaps });
  const restock = learning.replenish(ops, purchases, shop.trip, catalog, now, q);
  return {
    ...shop,
    settings,
    units: timeline.catalogFor(shop.trips.values()),
    catalog,
    itemPhotos: photosOf(ops, root),
    purchases,
    restock,
    conflicts: review.conflicts,
    recipes: planning.recipes(ops, review, root, catalog),
  };
};
