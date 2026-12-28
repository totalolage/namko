import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import { pushLimit } from "./client-http";
import type { Journal } from "./client-store";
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
  snapshot(awaited: ReadonlyMap<string, number>) {
    const operations = this.operations();
    const waiting = Arr.filter(operations, (o) => this.pending(o.id));
    const deferred = Arr.filter(waiting, (o) => !awaited.has(o.id));
    return {
      operations,
      pending: waiting.length,
      deferred: deferred.length,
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
  /** Stamped with derived sessions, see `sessionsAt`. */
  readonly operations: readonly Operation[];
  readonly trip: number;
}

// Only the kinds a concurrent edit or a session rollover can race with.
const racing: Partial<Record<Intent["kind"], Operation["kind"]>> = {
  add: "add",
  buy: "buy",
  set: "buy",
};

/**
 * The operation IDs this intent was decided against, or nothing for kinds that need none. Late
 * syncs can merge any run of sessions, so beyond the current and previous ones keep the newest
 * known operations. The projection reaches older ones through theirs, which bounds the payload.
 */
export function seenBy({ intent, operations, trip }: Decision) {
  const kind = racing[intent.kind];
  if (kind === undefined) return {};
  const known = Arr.filter(operations, (o) => o.kind === kind && sameItem(o, intent));
  const reachable = new Set(Arr.flatMap(known, (o) => o.seen ?? []));
  return {
    seen: Arr.map(
      Arr.filter(known, (o) => o.trip >= trip - 1 || !reachable.has(o.id)),
      (o) => o.id,
    ),
  };
}

function sameItem(candidate: Operation, intent: Intent) {
  return "item" in candidate && "item" in intent && candidate.item === intent.item;
}
