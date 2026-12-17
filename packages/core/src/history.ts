import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { searchKey } from "./ingredient-lookup";
import type { Operation } from "./operations";
import type { Quantities } from "./units";
export type Buy = Extract<Operation, { kind: "buy" }>;
type CommonPack = NonNullable<Extract<Operation, { kind: "set" }>["commonPacks"]>[number];
export type Ingredient = Pick<
  Extract<Operation, { kind: "add" }>,
  "item" | "name" | "amount" | "unit"
> & { readonly toTaste?: boolean | undefined };
type Size = Pick<Buy, "amount" | "unit" | "label">;
export type Row = Ingredient & { due: number | null; done: boolean; usual: Size[]; sizes: Size[] };

const packKey = (pack: CommonPack) => `${pack.amount}\u0000${searchKey(pack.unit)}`;

function appendPacks(group: CommonPack[], additions: readonly CommonPack[]) {
  for (const pack of additions) {
    if (!Arr.some(group, (existing) => packKey(existing) === packKey(pack))) group.push(pack);
  }
}

function recordRecipePacks(
  packs: Map<string, CommonPack[]>,
  op: Extract<Operation, { kind: "recipe" }>,
  root: (item: string) => string,
) {
  for (const line of op.ingredients ?? []) {
    if (line.commonPacks === undefined) continue;
    const item = root(line.item);
    const group = packs.get(item) ?? [];
    appendPacks(group, line.commonPacks);
    packs.set(item, group);
  }
}

/** Resolve aliases as of each edit. A later merge must retain both earlier pack lists. */
function packGroups() {
  const links = new Map<string, string>();
  const packs = new Map<string, CommonPack[]>();
  function resolve(item: string) {
    let id = item;
    while (links.has(id)) id = links.get(id) ?? id;
    return id;
  }
  function merge(item: string, into: string) {
    const source = resolve(item);
    const target = resolve(into);
    if (source === target) return;
    links.set(source, target);
    const group = packs.get(target) ?? [];
    appendPacks(group, packs.get(source) ?? []);
    packs.delete(source);
    packs.set(target, group);
  }
  return { resolve, merge, packs };
}

function itemPacks(ops: readonly Operation[], root: (item: string) => string) {
  const { resolve, merge, packs } = packGroups();
  for (const op of ops) {
    if (op.kind === "merge") merge(op.item, op.into);
    if (op.kind === "recipe") recordRecipePacks(packs, op, resolve);
    if (op.kind === "set" && op.commonPacks !== undefined) {
      const group: CommonPack[] = [];
      appendPacks(group, op.commonPacks);
      packs.set(resolve(op.item), group);
    }
  }
  return new Map(Arr.map([...packs], ([item, group]) => [root(item), group] as const));
}

// Declared packs are shortcuts, never purchases or evidence for restocking.
function offerPacks(packs: ReadonlyMap<string, readonly CommonPack[]>, q: Quantities, rows: Row[]) {
  for (const row of rows) {
    for (const pack of packs.get(row.item) ?? []) offerPack(row, pack, q);
  }
}

function offerPack(row: Row, pack: { amount: number; unit: string }, q: Quantities) {
  const source = { item: row.item, unit: pack.unit };
  if (q.base(source) !== q.base(row)) return;
  const amount = q.convert(source, pack.amount, row.unit);
  if (amount <= 0 || amount > 1e9) return;
  const size = Option.getOrElse(
    Arr.findFirst(row.sizes, (s) => s.amount === amount && s.label === undefined),
    () => ({
      amount,
      unit: row.unit,
    }),
  );
  if (!row.sizes.includes(size)) row.sizes.push(size);
  if (!row.usual.includes(size)) row.usual.push(size);
}
export function sizes(history: Buy[]) {
  const scored = new Map<string, { buy: Buy; score: number }>();
  let weight = 1;
  for (const buy of Arr.reverse(history)) {
    if (buy.amount === null) continue;
    const key = parts([buy.amount, buy.label]);
    const entry = scored.get(key) ?? { buy, score: 0 };
    entry.score += weight;
    scored.set(key, entry);
    weight *= 0.9;
  }
  const ranked = Array.from(scored.values()).sort((a, b) => b.score - a.score);
  const threshold = (ranked[0]?.score ?? 0) * 0.45;
  return {
    usual: Arr.map(
      Arr.filter(ranked, (x) => x.score >= threshold),
      (x) => x.buy,
    ),
    sizes: Arr.map(ranked, (x) => x.buy),
  };
}
function sequences(buys: Buy[]) {
  const groups = new Map<string, Set<string>>();
  for (const buy of buys) {
    const group = groups.get(buy.membership) ?? new Set<string>();
    group.delete(buy.item);
    group.add(buy.item);
    groups.set(buy.membership, group);
  }
  return groups;
}
type Edges = Map<string, Map<string, number>>;
function observe(edges: Edges, order: string[], weight: number) {
  for (const [index, item] of order.entries()) {
    const before = edges.get(item) ?? new Map<string, number>();
    for (const next of order.slice(index + 1)) before.set(next, (before.get(next) ?? 0) + weight);
    edges.set(item, before);
  }
}
function route(history: Buy[], trip: number) {
  const edges: Edges = new Map();
  for (const t of new Set(Arr.map(history, (b) => b.trip))) {
    if (t >= trip) continue;
    for (const group of sequences(Arr.filter(history, (b) => b.trip === t)).values()) {
      if (group.size > 1) observe(edges, [...group], 0.8 ** (trip - t - 1));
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
function due(history: Buy[], now: number) {
  const last = history.at(-1);
  const first = history[0];
  if (last === undefined || first === undefined || first.at === last.at) return false;
  const consumed = Arr.reduce(history.slice(0, -1), 0, (sum, b) => sum + (b.amount ?? 1));
  return consumed > 0 && (now - last.at) * consumed >= (last.at - first.at) * (last.amount ?? 1);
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
export const learning = { route, arrange, replenish, itemPacks, offerPacks };
