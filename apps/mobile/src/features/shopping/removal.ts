import * as Arr from "effect/Array";
import { measure } from "../../../../../packages/core/src/unit-catalog";
import type { Intent, List, Row } from "../core";
import { rowKey } from "./list-view";

export interface Removal {
  readonly row: Row;
  readonly membership: string;
  /** Purchases the row was drawn from. */
  readonly purchases: List["purchases"];
}

interface Household {
  readonly membership: string;
  readonly list: List;
}

function boughtIn({ units }: List, row: Row) {
  const target = measure(units, row.item, row.unit);
  return (purchases: List["purchases"]) =>
    Arr.reduce(purchases, 0, (sum, buy) => {
      if (buy.item !== row.item) return sum;
      const { base, scale } = measure(units, buy.item, buy.unit);
      return base === target.base ? sum + ((buy.amount ?? 0) * scale) / target.scale : sum;
    });
}

// Removing the last item can end the session, and a late sync can renumber it. Work from what is
// still owed, then add back what the projection subtracts for the current session.
function restoredAmount(list: List, { row, purchases }: Removal) {
  if (row.due === null) return null;
  const bought = boughtIn(list, row);
  const owed = row.due - (bought(list.purchases) - bought(purchases));
  if (owed <= 1e-9) return 0;
  const current = Arr.filter(list.purchases, (buy) => buy.trip === list.trip);
  return Number((owed + bought(current)).toFixed(9));
}

export const canRestore =
  ({ membership, list }: Household) =>
  (removal: Removal) => {
    const { row } = removal;
    const base = (unit: string) => measure(list.units, row.item, unit).base;
    return (
      membership === removal.membership &&
      restoredAmount(list, removal) !== 0 &&
      !Arr.some(
        list.rows,
        (current) => current.item === row.item && base(current.unit) === base(row.unit),
      )
    );
  };

/** Pass a projection from the moment of the tap. The screen's can predate the end of a session. */
export const restoreIntent =
  (list: List) =>
  (removal: Removal): Intent => {
    const { item, unit, name } = removal.row;
    return { kind: "add", item, unit, amount: restoredAmount(list, removal), name };
  };

export const withoutRemoval = (entry: Removal) => (entries: readonly Removal[]) =>
  Arr.filter(entries, (value) => value !== entry);

export const showRemoval = (entry: Removal) => (entries: readonly Removal[]) => [
  ...Arr.filter(entries, (value) => rowKey(value.row) !== rowKey(entry.row)),
  entry,
];
