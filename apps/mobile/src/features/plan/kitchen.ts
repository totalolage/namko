import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { t } from "../../locale";
import type { Intent, Need } from "../core";
import { formatNumber, formatQuantity, parseAmount } from "../format";
import type { Checked } from "../shopping/purchase";
import { collect } from "../submit";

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

/** A selectable need's key. */
export const needKey = (need: Pick<Need, "item" | "unit">) => `${need.item}\u0000${need.unit}`;

/** A typed amount that is not a number, named by its ingredient. */
export const amountError = (name: string) =>
  t(`Množství u „${name}“ musí být číslo.`, `Кількість для «${name}» має бути числом.`);

/** The part of the list total that did not come from the recipes. */
const kept = (need: Need) => Math.max(0, (need.current ?? 0) - (need.share ?? 0));

/** The proposed shortfall to buy, as typed text (P7). */
export function shortage(need: Need) {
  if (need.amount === null || need.proposed === null) return "";
  return formatNumber(Math.max(0, need.proposed - kept(need)));
}

/**
 * Confirms a kitchen check row. The list total becomes the kept amount plus the typed
 * shortfall, and that shortfall is recorded as the recipe share.
 */
export const checkIntent =
  (text: string) =>
  (need: Need): Checked<Intent> => {
    const base = { kind: "check", item: need.item, name: need.name, unit: need.unit } as const;
    if (need.amount === null)
      return { ok: true, value: { ...base, amount: null, share: null, expected: null } };
    const parsed = parseAmount(text);
    if (Option.isNone(parsed)) return { ok: false, error: amountError(need.name) };
    const share = parsed.value ?? 0;
    const amount = Number((kept(need) + share).toFixed(9));
    return { ok: true, value: { ...base, amount, share, expected: need.amount } };
  };

/** Needs whose recipe share changed after review (P6). The list waits for confirmation. */
export const changedNeeds = (needs: readonly Need[]) =>
  Arr.filter(needs, (need) => need.reviewed && need.changed);

/** The proposed total for a changed need, as typed text (P6). */
export const proposedTotal = (need: Need) =>
  need.proposed === null ? "" : formatNumber(need.proposed);

/** Confirms a reviewed total. Non-recipe amounts already on the list are kept. */
export const reviewIntent =
  (text: string) =>
  (need: Need): Checked<Intent> => {
    const parsed = parseAmount(text);
    if (Option.isNone(parsed)) return { ok: false, error: amountError(need.name) };
    const amount = parsed.value ?? 0;
    const share = Math.max(0, Number((amount - kept(need)).toFixed(9)));
    return {
      ok: true,
      value: {
        kind: "check",
        item: need.item,
        name: need.name,
        unit: need.unit,
        amount,
        share,
        expected: need.amount,
      },
    };
  };

const listed = (quantity: string) => t(`Na seznamu ${quantity}`, `У списку ${quantity}`);

/** What the list already holds for a need, shown beside it in the kitchen check. */
export const needDetail = (need: Need) =>
  need.current === null ? "" : listed(formatQuantity({ amount: need.current, unit: need.unit }));

/** Each need's suggested amount to buy, keyed for editing (P7). */
export const shortages = (needs: readonly Need[]) =>
  new Map(Arr.map(needs, (need) => [needKey(need), shortage(need)] as const));

export const amountOf = (amounts: ReadonlyMap<string, string>) => (need: Need) =>
  amounts.get(needKey(need)) ?? "";

/** Selects an unselected key and unselects a selected one. */
export const toggleKey =
  (key: string) =>
  (selected: ReadonlySet<string>): ReadonlySet<string> => {
    const next = new Set(selected);
    if (!next.delete(key)) next.add(key);
    return next;
  };

export const withAmount =
  (change: { readonly need: Need; readonly text: string }) =>
  (amounts: ReadonlyMap<string, string>): ReadonlyMap<string, string> =>
    new Map(amounts).set(needKey(change.need), change.text);

/** Every checked need as an intent, or the first invalid amount (P7). */
export const checkAll = (amounts: ReadonlyMap<string, string>) => (needs: readonly Need[]) =>
  collect(Arr.map(needs, (need) => checkIntent(amountOf(amounts)(need))(need)));
