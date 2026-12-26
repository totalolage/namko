import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import { pushLimit } from "./client-http";
import type { Journal } from "./client-store";
import { project } from "./list";
import type { Intent, Operation } from "./operations";

interface Entry {
  readonly operation: Operation;
  readonly seq: number;
  readonly pending: boolean;
}
const entryOrder = Order.combine(
  Order.mapInput(Order.Boolean, (entry: Entry) => entry.pending),
  Order.mapInput(Order.Number, (entry: Entry) => entry.seq),
);

/**
 * In-memory mirror of the active membership's journal. Confirmed operations follow server pull
 * order, so every device projects the same sequence. Pending operations follow in local order.
 */
export class Mirror {
  private readonly entries = new Map<string, Entry>();
  private seq = 0;
  cursor = 0;
  constructor(journal: Journal) {
    this.replace(journal);
  }
  replace(journal: Journal) {
    this.entries.clear();
    this.seq = 0;
    const pending = new Set(journal.pending);
    for (const operation of journal.operations) this.put(operation, pending.has(operation.id));
    this.cursor = journal.cursor;
  }
  put(operation: Operation, pending: boolean) {
    this.entries.set(operation.id, { operation, seq: ++this.seq, pending });
  }
  acknowledge(operations: readonly Operation[]) {
    for (const { id } of operations) this.confirm(id);
  }
  operations() {
    return Arr.map(this.sorted(), (entry) => entry.operation);
  }
  outbox() {
    return Arr.map(Arr.take(this.waiting(), pushLimit), (entry) => entry.operation);
  }
  pending(id: string) {
    return this.entries.get(id)?.pending === true;
  }
  snapshot(membership: string, awaited: ReadonlyMap<string, number>) {
    const operations = this.operations();
    const waiting = Arr.filter(operations, (o) => this.pending(o.id));
    const deferred = Arr.filter(waiting, (o) => !awaited.has(o.id));
    const closures = Arr.filter(
      deferred,
      (o) => o.kind === "finish" && o.membership === membership,
    );
    const trip = closures.length === 0 ? 0 : project(operations).trip;
    return {
      operations,
      pending: waiting.length,
      deferred: deferred.length,
      deferredClosure: Arr.some(closures, (o) => o.trip === trip - 1),
    };
  }
  private confirm(id: string) {
    const entry = this.entries.get(id);
    if (entry !== undefined) this.entries.set(id, { ...entry, pending: false });
  }
  private sorted() {
    return Arr.sort(this.entries.values(), entryOrder);
  }
  private waiting() {
    return Arr.filter(this.sorted(), (entry) => entry.pending);
  }
}

export interface Decision {
  readonly intent: Intent;
  readonly operations: readonly Operation[];
  readonly trip: number;
}

/** The operation IDs this intent was decided against, or nothing for kinds that need none. */
export function seenBy(decision: Decision) {
  const { intent, operations, trip } = decision;
  const rule = seenRules[intent.kind];
  if (rule === undefined) return {};
  return {
    seen: Arr.map(
      Arr.filter(operations, (o) => rule(o, intent, trip)),
      (o) => o.id,
    ),
  };
}

type Seen = (candidate: Operation, intent: Intent, trip: number) => boolean;
// Only the events a concurrent edit or an offline closure can race with, to keep payloads per trip.
const seenRules: Partial<Record<Intent["kind"], Seen>> = {
  add: (o, intent, trip) => o.kind === "add" && o.trip === trip && sameItem(o, intent),
  buy: (o, intent, trip) => o.kind === "buy" && o.trip === trip && sameItem(o, intent),
  set: (o, intent, trip) => o.kind === "buy" && o.trip === trip - 1 && sameItem(o, intent),
  finish: (o, _intent, trip) => (o.kind === "join" || o.kind === "buy") && o.trip === trip,
};

function sameItem(candidate: Operation, intent: Intent) {
  return "item" in candidate && "item" in intent && candidate.item === intent.item;
}
