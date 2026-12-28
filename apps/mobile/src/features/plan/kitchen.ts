import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { needKey, stockStops } from "../../../../../packages/core/src/stock";
import { t } from "../../locale";
import type { Intent, Need } from "../core";
import { formatQuantity } from "../format";
import { toTaste } from "../units/units";

/** Kitchen check needs grouped by household item. Units that do not convert stay apart. */
export interface NeedGroup {
  readonly item: string;
  readonly name: string;
  readonly needs: readonly Need[];
}

export function needGroups(needs: readonly Need[]): NeedGroup[] {
  const groups: NeedGroup[] = [];
  for (const need of needs) {
    const index = Arr.findFirstIndex(groups, (group) => group.item === need.item);
    if (Option.isNone(index)) groups.push({ item: need.item, name: need.name, needs: [need] });
    else {
      const group = groups[index.value];
      if (group !== undefined) groups[index.value] = { ...group, needs: [...group.needs, need] };
    }
  }
  return groups;
}

export { needKey } from "../../../../../packages/core/src/stock";

/** A typed amount that is not a number, named by its ingredient. */
export const amountError = (name: string) =>
  t(`Množství u „${name}“ musí být číslo.`, `Кількість для «${name}» має бути числом.`);

export const remaining = (stock: number) => (need: Need) =>
  need.amount === null ? null : Math.max(0, Number((need.amount - stock).toFixed(9)));

/** A stock slider's range: up to the recipe requirement, in the need's own unit. */
export const stockRange = (need: Need) => {
  const max = need.amount ?? 0;
  return { max, step: max > 0 ? max / stockStops({ amount: max, unit: need.unit }) : 1 };
};

/** The list already holds current. Only the missing quantity is added. */
export function kitchenAdditions(input: {
  readonly needs: readonly Need[];
  readonly missing: ReadonlySet<string>;
  readonly stock: ReadonlyMap<string, number>;
}): Intent[] {
  return Arr.flatMap(input.needs, (need) => {
    const key = needKey(need);
    if (!input.missing.has(key)) return [];
    const amount = remaining(input.stock.get(key) ?? 0)(need);
    if (amount === 0) return [];
    return [{ kind: "add", item: need.item, name: need.name, unit: need.unit, amount }];
  });
}

type Quantity = (quantity: { readonly amount: number | null; readonly unit: string }) => string;

/** A kitchen row's title: the item and its total in the need's unit. */
export const needTitle = (quantity: Quantity) => (need: Need) => {
  const amount = quantity(need);
  return amount === "" ? need.name : `${need.name} · ${amount}`;
};

/** A kitchen row's second line: its total in another unit, to taste, and what the list holds. */
export const needLine = (quantity: Quantity) => (need: Need) => {
  const total = need.equivalent === undefined ? "" : quantity(need.equivalent);
  const parts = [
    total === "" ? "" : t(`${total} celkem`, `${total} загалом`),
    need.toTaste === true ? toTaste() : "",
    needDetail(need),
  ];
  return Arr.join(
    Arr.filter(parts, (part) => part !== ""),
    " · ",
  );
};

/** Whether a row shows its home-stock slider: checked and measured. */
export const showsStock = (missing: ReadonlySet<string>) => (need: Need) =>
  missing.has(needKey(need)) && need.amount !== null;

/** The line under a stock slider: what is left to buy, or that home stock is enough. */
export const stockOutcome = (quantity: Quantity) => (stock: number) => (need: Need) => {
  const left = remaining(stock)(need) ?? 0;
  if (left <= 0) return { label: t("Máme dost", "Маємо достатньо"), amount: "" };
  return { label: t("Dokoupit", "Докупити"), amount: quantity({ amount: left, unit: need.unit }) };
};

/** How much of a need the household has at home, by need key. */
export const withStock =
  (change: { readonly need: Need; readonly amount: number }) =>
  (stock: ReadonlyMap<string, number>): ReadonlyMap<string, number> =>
    new Map(stock).set(needKey(change.need), change.amount);

const listed = (quantity: string) => t(`Na seznamu ${quantity}`, `У списку ${quantity}`);

/** What the list already holds for a need, shown beside it in the kitchen check. */
export const needDetail = (need: Need) =>
  need.current === null ? "" : listed(formatQuantity({ amount: need.current, unit: need.unit }));

/** Selects an unselected key and unselects a selected one. */
export const toggleKey =
  (key: string) =>
  (selected: ReadonlySet<string>): ReadonlySet<string> => {
    const next = new Set(selected);
    if (!next.delete(key)) next.add(key);
    return next;
  };
