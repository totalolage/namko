import * as Arr from "effect/Array";
import { measure } from "../../../../../packages/core/src/unit-catalog";
import type { Intent, List, Row } from "../core";
import { rowKey } from "./list-view";

export interface Removal {
  readonly row: Row;
  readonly membership: string;
  readonly trip: number;
}

export const canRestore =
  ({ membership, list }: { readonly membership: string; readonly list: List }) =>
  (removal: Removal) => {
    const { row } = removal;
    const base = (unit: string) => measure(list.units, row.item, unit).base;
    return (
      membership === removal.membership &&
      list.trip === removal.trip &&
      !Arr.some(
        list.rows,
        (current) => current.item === row.item && base(current.unit) === base(row.unit),
      )
    );
  };

// The projection subtracts active purchases again, so restore the full need.
export function restoreIntent({ item, unit, amount, name }: Row): Intent {
  return { kind: "add", item, unit, amount, name };
}

export const withoutRemoval = (entry: Removal) => (entries: readonly Removal[]) =>
  Arr.filter(entries, (value) => value !== entry);

export const showRemoval = (entry: Removal) => (entries: readonly Removal[]) => [
  ...Arr.filter(entries, (value) => rowKey(value.row) !== rowKey(entry.row)),
  entry,
];
