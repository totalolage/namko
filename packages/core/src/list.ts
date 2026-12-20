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

function decisions(ops: readonly Operation[]): Decisions {
  const choices = new Map<string, string>();
  for (const op of ops)
    if (op.kind === "resolve" && !choices.has(op.conflict)) choices.set(op.conflict, op.choice);
  return { choices, conflicts: [] };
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
function participantsOf(ops: Operation[]) {
  const joined = new Set<string>();
  const finished = new Set<string>();
  let closed = false;
  for (const op of ops) {
    if (op.kind === "join" || op.kind === "buy") joined.add(op.membership);
    if (op.kind !== "finish" || !joined.has(op.membership)) continue;
    finished.add(op.membership);
    const observed = new Set(
      Arr.flatMap(ops, (e) =>
        (e.kind === "join" || e.kind === "buy") && op.seen?.includes(e.id) === true
          ? [e.membership]
          : [],
      ),
    );
    if (
      op.everyone ||
      (op.seen === undefined
        ? finished.size === joined.size
        : observed.has(op.membership) && Arr.every([...observed], (m) => finished.has(m)))
    )
      closed = true;
  }
  return { closed, participants: [...joined], finished: [...finished] };
}
function historyOf(ops: Operation[], review: Decisions) {
  const undone = new Set(Arr.flatMap(ops, (o) => (o.kind === "undo" ? [o.purchase] : [])));
  const active = new Map<string, Buy>();
  for (const op of ops) {
    if (op.kind !== "buy" || undone.has(op.purchase) || active.has(op.purchase)) continue;
    const other = Option.getOrUndefined(
      Arr.findFirst(
        [...active.values()],
        (b) =>
          b.trip === op.trip &&
          b.item === op.item &&
          b.unit === op.unit &&
          op.seen?.includes(b.id) !== true &&
          b.seen?.includes(op.id) !== true &&
          (b.membership !== op.membership || op.seen !== undefined),
      ),
    );
    if (other !== undefined) {
      const id = parts(["buy", ...[op.purchase, other.purchase].sort((a, b) => (a < b ? -1 : 1))]);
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
    op.seen?.includes(previous.id) !== false ||
    previous.seen?.includes(op.id) === true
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
    (b) => b.trip === op.trip - 1 && q.key(b) === q.key(op) && op.seen?.includes(b.id) === false,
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
type Check = Extract<Operation, { kind: "check" }>;
const checkKey = (q: Quantities, c: Check) => parts([q.key(c), c.expected === null]);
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
function rekeyChecks(q: Quantities, checks: Map<string, Check>) {
  const before = [...checks.values()];
  checks.clear();
  for (const c of before) {
    const old = checks.get(checkKey(q, c));
    if (old === undefined) checks.set(checkKey(q, c), c);
    else
      checks.set(checkKey(q, c), {
        ...old,
        share: rounded((old.share ?? 0) + q.convert(c, c.share ?? 0, old.unit)),
        expected: rounded((old.expected ?? 0) + q.convert(c, c.expected ?? 0, old.unit)),
      });
  }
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
  const checks = new Map<string, Check>();
  const additions = new Map<string, Addition>();
  for (const op of events) {
    if (op.kind === "link") {
      q = timeline.advance();
      rekeyNeeds(q, needs);
      rekeyChecks(q, checks);
      continue;
    }
    if (op.kind === "check") checks.set(checkKey(q, op), op);
    if (op.kind === "add" && op.trip > 0 && overlaps(q, op, additions, review)) continue;
    if (op.kind === "set" && op.photoOnly === true) continue;
    edit(q, needs, op.kind === "set" ? reconcile(q, op, purchases, review, catalog) : op, catalog);
  }
  return { q, checks: [...checks.values()] };
}
function shopping(
  timeline: Timeline,
  ops: Operation[],
  catalog: Map<string, string>,
  purchases: Buy[],
  review: Decisions,
) {
  let q = timeline.initial;
  let needs = new Map<string, Ingredient>();
  const trips = new Map<number, Row[]>();
  for (let trip = 0; ; trip++) {
    const events = Arr.filter(ops, (o) => o.trip === trip);
    const state = participantsOf(events);
    const edited = applyEdits(timeline, q, events, needs, catalog, purchases, review);
    q = edited.q;
    const measuredKeys = new Set(
      Arr.flatMap([...needs.values()], (n) => (n.amount === null ? [] : [edited.q.key(n)])),
    );
    const rows = learning.arrange(
      Arr.map([...needs.values()], (n) => rowOf(edited.q, n, purchases, trip, measuredKeys)),
      learning.route(purchases, trip),
    );
    // Carry the learned order, never this trip’s manual rearrangement.
    const beforeMoves = rows.slice();
    for (const op of events) move(rows, op);
    trips.set(trip, rows);
    if (!state.closed) return { ...state, trip, rows, trips, checks: edited.checks };
    needs = carry(q, beforeMoves);
  }
}
export function project(operations: readonly Operation[]) {
  return projectAt(DateTime.toEpochMillis(DateTime.nowUnsafe()))(operations);
}
export const projectAt = (now: number) => (operations: readonly Operation[]) => {
  const review = decisions(operations);
  const unique = [...new Map(Arr.map(operations, (o) => [o.id, o])).values()];
  const root = canonical(unique);
  const catalog = catalogOf(unique, root);
  const ordered = unique.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const ops = Arr.map(ordered, (o) => ("item" in o ? { ...o, item: root(o.item) } : o));
  // Explicit household names outrank cached labels on additions and recipe lines.
  for (const op of ops) {
    if (op.kind === "set" && op.name !== undefined) catalog.set(op.item, op.name);
  }
  const timeline = quantities({ ops: [...ops].sort((a, b) => a.trip - b.trip), root });
  const q = timeline.current;
  const purchases = historyOf(ops, review);
  const { checks, ...shop } = shopping(timeline, ops, catalog, purchases, review);
  const restock = learning.replenish(ops, purchases, shop.trip, catalog, now, q);
  return {
    ...shop,
    units: timeline.catalogFor(shop.trips.values()),
    catalog,
    itemPhotos: photosOf(ops, root),
    purchases,
    restock,
    conflicts: review.conflicts,
    ...planning.meals(ops, { ...shop, q, checks }, review, root, catalog),
  };
};
