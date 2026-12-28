import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import type { Operation } from "./operations";
import type { Quantities } from "./units";
export type Buy = Extract<Operation, { kind: "buy" }>;
export type Ingredient = Pick<
  Extract<Operation, { kind: "add" }>,
  "item" | "name" | "amount" | "unit"
> & { readonly toTaste?: boolean | undefined };
interface Size {
  readonly amount: number;
  readonly unit: string;
  readonly label?: string | undefined;
}
export type Row = Ingredient & { due: number | null; done: boolean; usual: Size[]; sizes: Size[] };

export function sizes(history: Buy[]) {
  const scored = new Map<string, { size: Size; score: number }>();
  let weight = 1;
  for (const buy of Arr.reverse(history)) {
    if (buy.amount === null || buy.amount <= 0) continue;
    const size: Size = { amount: buy.amount, unit: buy.unit, label: buy.label };
    const key = parts([size.amount, size.unit, size.label]);
    const entry = scored.get(key) ?? { size, score: 0 };
    entry.score += weight;
    scored.set(key, entry);
    weight *= 0.9;
  }
  const ranked = Array.from(scored.values()).sort((a, b) => b.score - a.score);
  const threshold = (ranked[0]?.score ?? 0) * 0.45;
  return {
    usual: Arr.map(
      Arr.filter(ranked, (x) => x.score >= threshold),
      (x) => x.size,
    ),
    sizes: Arr.map(ranked, (x) => x.size),
  };
}
function walks(buys: Buy[], routeGapMs: number): string[][] {
  const byMember = new Map<string, Buy[]>();
  for (const buy of buys) {
    const group = byMember.get(buy.membership) ?? [];
    group.push(buy);
    byMember.set(buy.membership, group);
  }
  const result: string[][] = [];
  for (const group of byMember.values()) {
    let current = new Set<string>();
    let lastAt: number | undefined;
    for (const buy of group) {
      if (lastAt !== undefined && buy.at - lastAt > routeGapMs) {
        if (current.size > 1) result.push([...current]);
        current = new Set<string>();
      }
      current.delete(buy.item);
      current.add(buy.item);
      lastAt = buy.at;
    }
    if (current.size > 1) result.push([...current]);
  }
  return result;
}
type Edges = Map<string, Map<string, number>>;
function observe(edges: Edges, order: string[], weight: number) {
  for (const [index, item] of order.entries()) {
    const before = edges.get(item) ?? new Map<string, number>();
    for (const next of order.slice(index + 1)) before.set(next, (before.get(next) ?? 0) + weight);
    edges.set(item, before);
  }
}
function route(history: Buy[], trip: number, routeGaps: ReadonlyMap<number, number>) {
  const edges: Edges = new Map();
  for (const t of new Set(Arr.map(history, (b) => b.trip))) {
    if (t >= trip) continue;
    for (const walk of walks(
      Arr.filter(history, (b) => b.trip === t),
      routeGaps.get(t) ?? Number.POSITIVE_INFINITY,
    )) {
      observe(edges, walk, 0.8 ** (trip - t - 1));
    }
  }
  return edges;
}
function preference(edges: Edges, a: string, b: string) {
  return (edges.get(a)?.get(b) ?? 0) - (edges.get(b)?.get(a) ?? 0);
}
function arrange(rows: Row[], edges: Edges) {
  // Insert known items above their earlier stops. New items stay at the bottom.
  const result: Row[] = [];
  for (const row of rows) {
    const index = Option.getOrElse(
      Arr.findFirstIndex(
        result,
        (other) => !edges.has(other.item) || preference(edges, other.item, row.item) > 0,
      ),
      () => -1,
    );
    if (edges.has(row.item) && index >= 0) result.splice(index, 0, row);
    else result.push(row);
  }
  return result;
}
function boughtAmount(buy: Buy) {
  return buy.amount !== null && buy.amount > 0 ? buy.amount : 1;
}
function due(history: Buy[], now: number) {
  const last = history.at(-1);
  const first = history[0];
  if (last === undefined || first === undefined || first.at === last.at) return false;
  const consumed = Arr.reduce(history.slice(0, -1), 0, (sum, b) => sum + boughtAmount(b));
  return consumed > 0 && (now - last.at) * consumed >= (last.at - first.at) * boughtAmount(last);
}
function replenish(
  ops: readonly Operation[],
  history: Buy[],
  trip: number,
  catalog: Map<string, string>,
  now: number,
  q: Quantities,
) {
  const skipped = new Set(
    Arr.flatMap(ops, (o) => (o.kind === "skip" && (o.forever || o.trip === trip) ? [o.item] : [])),
  );
  const groups = new Map<string, Buy[]>();
  for (const b of history) {
    if (skipped.has(b.item)) continue;
    const key = q.key(b);
    const group = groups.get(key) ?? [];
    group.push(b);
    groups.set(key, group);
  }
  const rows: Row[] = [];
  for (const group of groups.values()) {
    const last = group.at(-1);
    if (last === undefined) continue;
    const historyInUnit = Arr.map(group, (b) => q.inUnit(b, last.unit));
    if (!due(historyInUnit, now)) continue;
    const { item, unit, amount } = last;
    rows.push({
      item,
      name: catalog.get(item) ?? item,
      unit,
      amount,
      due: amount,
      done: false,
      ...sizes(historyInUnit),
    });
  }
  return rows;
}
interface Conflict {
  id: string;
  description: string;
  choices: string[];
}
export interface Decisions {
  conflicts: Conflict[];
  choices: Map<string, string>;
  /** Whether the later edit was decided with this operation on its device, directly or through another. */
  knows: (later: Operation, id: string) => boolean;
}

export function parts(fields: readonly (string | number | boolean | undefined)[]) {
  return Arr.join(
    Arr.map(fields, (x) => {
      const value = String(x ?? "");
      return `${value.length}-${value}`;
    }),
    "",
  );
}
export const learning = { route, arrange, replenish };
