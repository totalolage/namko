import * as Arr from "effect/Array";
import { baseUnit, type Intent, type List, type Row } from "../core";

export interface Removal {
  readonly row: Row;
  readonly membership: string;
  readonly trip: number;
}

export const canRestore =
  ({ membership, list }: { readonly membership: string; readonly list: List }) =>
  (removal: Removal) => {
    const { row } = removal;
    return (
      membership === removal.membership &&
      list.trip === removal.trip &&
      !Arr.some(
        list.rows,
        (current) => current.item === row.item && baseUnit(current.unit) === baseUnit(row.unit),
      )
    );
  };

// The projection subtracts active purchases again, so restore the full need.
export function restoreIntent({ item, unit, amount, name }: Row): Intent {
  return { kind: "add", item, unit, amount, name };
}
