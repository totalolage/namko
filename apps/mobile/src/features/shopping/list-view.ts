import * as Arr from "effect/Array";
import type { Buy, Intent, List, Row } from "../core";
import { formatQuantity } from "../format";

/** A stable key for a list row. The same item can be listed once per unit. */
export const rowKey = (row: Pick<Row, "item" | "unit">) => `${row.item}\u0000${row.unit}`;

/** This trip's active purchases, newest first. */
export const tripPurchases = (list: Pick<List, "purchases" | "trip">): Buy[] =>
  Arr.reverse(Arr.filter(list.purchases, (buy) => buy.trip === list.trip));

/** What the shopping screen shows for one membership (L0, L1, L7–L9). */
export interface ListView {
  /** Unchecked rows from top to bottom. The next row to pick is the last one. */
  readonly outstanding: readonly Row[];
  readonly next: Row | undefined;
  readonly basket: readonly Buy[];
  readonly done: number;
  readonly total: number;
  readonly joined: boolean;
  /** Someone else has joined or ticked and has not finished. */
  readonly othersShopping: number;
  /** I finished and others are still shopping (F2). */
  readonly finished: boolean;
  readonly empty: boolean;
  readonly everythingBought: boolean;
}

export const listView =
  (membership: string) =>
  (list: List): ListView => {
    const outstanding = Arr.filter(list.rows, (row) => !row.done);
    const others = Arr.filter(
      list.participants,
      (id) => id !== membership && !Arr.contains(list.finished, id),
    );
    return {
      outstanding,
      next: outstanding.at(-1),
      basket: tripPurchases(list),
      done: list.rows.length - outstanding.length,
      total: list.rows.length,
      joined: Arr.contains(list.participants, membership),
      othersShopping: others.length,
      finished: Arr.contains(list.finished, membership),
      empty: list.rows.length === 0,
      everythingBought: list.rows.length > 0 && outstanding.length === 0,
    };
  };

/** The outstanding amount, or blank for a name-only need. */
export const rowAmount = (row: Row) => formatQuantity({ amount: row.due, unit: row.unit });

/** Progress as a fraction for the track. */
export const progress = (view: Pick<ListView, "done" | "total">) =>
  view.total === 0 ? 0 : view.done / view.total;

/** The row a route names by item and unit. */
export const findRow = (key: Pick<Row, "item" | "unit">) => (rows: readonly Row[]) =>
  Arr.findFirst(rows, (row) => rowKey(row) === rowKey(key));

/** A drop targets the full trip order, including rows hidden in the basket. */
export function moveIntent(input: {
  readonly rows: readonly Row[];
  readonly row: Row;
  readonly to: number;
}): Intent | undefined {
  const { rows, row, to } = input;
  const target = Arr.filter(rows, (candidate) => !candidate.done)[to];
  if (target === undefined || row.done || rowKey(target) === rowKey(row)) return undefined;
  return { kind: "move", item: row.item, unit: row.unit, index: rows.indexOf(target) };
}
