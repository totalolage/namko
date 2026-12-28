import * as Arr from "effect/Array";
import type { Buy, Intent, List, Row } from "../core";
import { formatNumber, formatPurchase, formatQuantity } from "../format";
import { pieceUnit } from "../units/units";

/** A stable key for a list row. The same item can be listed once per unit. */
export const rowKey = (row: Pick<Row, "item" | "unit">) => `${row.item}\u0000${row.unit}`;

/** This trip's active purchases, newest first. */
export const tripPurchases = (list: Pick<List, "purchases" | "trip">): Buy[] =>
  Arr.reverse(Arr.filter(list.purchases, (buy) => buy.trip === list.trip));

/**
 * Purchase ids as they arrived. Another device's older purchase can sync late, and it
 * joins at the top like any other, so rows already shown never make room among them.
 * The same value back means nothing arrived or left.
 */
export const arrivalOrder = (shown: readonly string[]) => (purchases: readonly string[]) => {
  const kept = Arr.filter(shown, (id) => purchases.includes(id));
  const arrived = Arr.filter(purchases, (id) => !shown.includes(id));
  return arrived.length === 0 && kept.length === shown.length ? shown : [...arrived, ...kept];
};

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

/** Pieces read as a bare count and a single piece as nothing; other units keep their name. */
function shoppingQuantity(quantity: { readonly amount: number | null; readonly unit: string }) {
  if (quantity.unit !== pieceUnit) return formatQuantity(quantity);
  return quantity.amount === null || quantity.amount === 1 ? "" : formatNumber(quantity.amount);
}

/** The outstanding amount, or blank for a name-only need or a single piece. */
export const rowAmount = (row: Row) => shoppingQuantity({ amount: row.due, unit: row.unit });

/** A basket row's amount: counted packs with their size, a named package, or the quantity. */
export const basketAmount = (buy: Pick<Buy, "amount" | "unit" | "label" | "pack">) =>
  buy.pack === undefined && buy.label === undefined ? shoppingQuantity(buy) : formatPurchase(buy);

/** Progress as a fraction for the track. */
export const progress = (view: Pick<ListView, "done" | "total">) =>
  view.total === 0 ? 0 : view.done / view.total;

/** Checked/total count shown centered inside the shopping progress bar. */
export const progressCount = (view: Pick<ListView, "done" | "total">) =>
  `${view.done}/${view.total}`;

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
