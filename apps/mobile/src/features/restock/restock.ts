import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import { t } from "../../locale";
import type { Buy, Intent, List, Row } from "../core";
import { formatNumber, matchesQuery } from "../format";
import type { ItemDraft } from "../shopping/draft";

/** A restock suggestion and the matching unchecked row already on the list (R1). */
export interface Suggestion {
  readonly row: Row;
  readonly listed: Row | undefined;
}

export const suggestions = (list: Pick<List, "restock" | "rows">): Suggestion[] =>
  Arr.map(list.restock, (row) => ({
    row,
    listed: Option.getOrUndefined(
      Arr.findFirst(list.rows, (r) => r.item === row.item && r.unit === row.unit && !r.done),
    ),
  }));

/** Adds the suggestion, increasing a matching need already listed. Never adds automatically. */
export const restockIntent = (row: Row): Intent => ({
  kind: "add",
  item: row.item,
  name: row.name,
  unit: row.unit,
  amount: row.amount,
});

/** Skip for this trip, or hide across trips. Hidden items stay searchable. */
export const skipIntent =
  (forever: boolean) =>
  (row: Pick<Row, "item">): Intent => ({
    kind: "skip",
    item: row.item,
    forever,
  });

/** One searchable household item in the purchase history (R2). */
export interface PastItem {
  readonly item: string;
  readonly name: string;
  readonly last: Buy;
  readonly sizes: readonly Buy[];
}

export const pastItems =
  (query: string) =>
  (list: Pick<List, "purchases" | "catalog">): PastItem[] => {
    const items = new Map<string, PastItem>();
    for (const buy of Arr.reverse(list.purchases)) {
      const name = list.catalog.get(buy.item) ?? buy.item;
      const known = items.get(buy.item);
      if (known === undefined)
        items.set(buy.item, { item: buy.item, name, last: buy, sizes: [buy] });
      else items.set(buy.item, { ...known, sizes: [...known.sizes, buy] });
    }
    return Arr.filter(Array.from(items.values()), (past) => matchesQuery(query)(past.name));
  };

/** Re-adding a past purchase prefills the add form with its amount and unit. */
export const pastDraft = (past: Pick<PastItem, "name" | "last">): ItemDraft => ({
  name: past.name,
  amount: past.last.amount === null ? "" : formatNumber(past.last.amount),
  unit: past.last.unit,
});

/** Merges a duplicate into the surviving item without losing references or history (R3). */
export const mergeIntent =
  (into: string) =>
  (item: string): Intent => ({ kind: "merge", item, into });

/** The two picks of a merge (R3): the duplicate first, then the item that stays. */
export const mergeView =
  (picks: { readonly duplicate: string; readonly survivor: string }) =>
  (catalog: ReadonlyMap<string, string>) => {
    const name = (item: string) => catalog.get(item) ?? item;
    const candidates = Arr.filter(
      Arr.sort(
        Array.from(catalog),
        Order.mapInput(Order.String, ([, label]: readonly [string, string]) => label),
      ),
      ([item]) => item !== picks.duplicate,
    );
    return {
      candidates,
      prompt:
        picks.duplicate === ""
          ? t("Vyberte duplicitní položku.", "Виберіть товар-дублікат.")
          : t(`Sloučit „${name(picks.duplicate)}“ do:`, `Об’єднати «${name(picks.duplicate)}» з:`),
      kept: picks.survivor === "" ? undefined : name(picks.survivor),
      ready: picks.duplicate !== "" && picks.survivor !== "",
    };
  };
