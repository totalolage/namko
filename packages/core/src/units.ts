import * as Str from "effect/String";
import type { Operation } from "./operations";
import { buildUnits, measure, type UnitLink, unitReplay } from "./unit-catalog";

export const rounded = (n: number) => Number(n.toFixed(9));
interface Dimension {
  readonly item: string;
  readonly unit: string;
}
export type Quantities = ReturnType<typeof measures>;

function addName(names: Set<string>, unit: string) {
  if (Str.trim(unit) !== "") names.add(unit);
}

function collectOp(
  op: Operation,
  root: (item: string) => string,
  names: Set<string>,
  links: UnitLink[],
) {
  if (op.kind === "link") {
    const { forItem, from, to, fromAmount, toAmount } = op;
    const link = { from, to, fromAmount, toAmount };
    links.push(forItem === undefined ? link : { ...link, forItem: root(forItem) });
    return;
  }
  if (op.kind === "recipe") {
    for (const line of op.ingredients ?? []) addName(names, line.unit);
    return;
  }
  if (op.kind === "buy" && op.pack !== undefined) addName(names, op.pack.unit);
  if (op.kind === "unit" || op.kind === "buy") addName(names, op.unit);
}

export function quantities({
  ops,
  root,
}: {
  readonly ops: readonly Operation[];
  readonly root: (item: string) => string;
}) {
  const names = new Set<string>();
  const links: UnitLink[] = [];
  for (const op of ops) collectOp(op, root, names, links);
  const current = measures(() => buildUnits([...names], links));
  // Only surviving shopping rows teach vocabulary. Replay still uses every edit.
  function catalogFor(trips: Iterable<readonly Dimension[]>) {
    const visible = new Set(names);
    for (const rows of trips) {
      for (const row of rows) addName(visible, row.unit);
    }
    return visible.size === names.size ? current.units : buildUnits([...visible], links);
  }
  // A set/remove predating a link addressed only its original row.
  const replay = unitReplay(links);
  const advance = () => {
    const snapshot = replay();
    return snapshot === undefined ? current : measures(snapshot);
  };
  return { current, catalogFor, initial: advance(), advance };
}
function measures(build: () => ReturnType<typeof buildUnits>) {
  let cached: ReturnType<typeof buildUnits> | undefined;
  const catalog = () => {
    cached ??= build();
    return cached;
  };
  const base = (i: Dimension) => measure(catalog(), i.item, i.unit).base;
  const scale = (i: Dimension) => measure(catalog(), i.item, i.unit).scale;
  const key = (i: Dimension) => `${i.item.length}-${i.item}${base(i)}`;
  const convert = (i: Dimension, amount: number, unit: string) =>
    rounded((amount * scale(i)) / scale({ item: i.item, unit }));
  function inUnit(b: Extract<Operation, { kind: "buy" }>, unit: string) {
    if (b.unit === unit || unit === "" || b.amount === null) return b;
    return { ...b, unit, amount: convert(b, b.amount, unit) };
  }
  return {
    get units() {
      return catalog();
    },
    base,
    scale,
    key,
    convert,
    inUnit,
  };
}
