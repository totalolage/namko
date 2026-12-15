import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { t } from "../../locale";
import type { Buy, Intent, Row } from "../core";
import { formatNumber, formatPurchase, formatQuantity, parseAmount } from "../format";

type BuyIntent = Extract<Intent, { kind: "buy" }>;

function buy(
  row: Pick<Row, "item">,
  size: Pick<Buy, "amount" | "unit" | "label">,
  purchase: string,
): BuyIntent {
  const intent: BuyIntent = {
    kind: "buy",
    item: row.item,
    unit: size.unit,
    amount: size.amount,
    purchase,
  };
  return size.label === undefined ? intent : { ...intent, label: size.label };
}

/** A purchase the shopper can record with one tap. */
export interface PurchaseChoice {
  readonly key: string;
  readonly title: string;
  readonly detail: string;
  readonly intent: BuyIntent;
}

/**
 * A normal tap. With one usual size record it, with several open the picker,
 * otherwise record the outstanding amount.
 */
export type Tap = { readonly kind: "buy"; readonly intent: BuyIntent } | { readonly kind: "pick" };

export const tap =
  (id: () => string) =>
  (row: Row): Tap => {
    const [usual] = row.usual;
    if (row.usual.length > 1) return { kind: "pick" };
    if (usual !== undefined) return { kind: "buy", intent: buy(row, usual, id()) };
    return { kind: "buy", intent: buy(row, { amount: row.due, unit: row.unit }, id()) };
  };

function remainder(row: Row, size: Pick<Buy, "amount" | "unit">) {
  if (row.due === null || size.amount === null || size.unit !== row.unit) return "";
  const left = row.due - size.amount;
  return left > 0
    ? t(
        `zbývá ${formatQuantity({ amount: left, unit: row.unit })}`,
        `залишається ${formatQuantity({ amount: left, unit: row.unit })}`,
      )
    : "";
}

function choice(row: Row, size: Buy, id: () => string): PurchaseChoice {
  return {
    key: `${size.amount ?? ""}\u0000${size.unit}\u0000${size.label ?? ""}`,
    title: formatPurchase(size),
    detail: remainder(row, size),
    intent: buy(row, size, id()),
  };
}

/** The picker (L4): usual shortcuts, the planned amount and older sizes. */
export interface PurchaseOptions {
  readonly planned: PurchaseChoice | undefined;
  readonly usual: readonly PurchaseChoice[];
  readonly older: readonly PurchaseChoice[];
}

export const purchaseOptions =
  (id: () => string) =>
  (row: Row): PurchaseOptions => {
    const usual = Arr.map(row.usual, (size) => choice(row, size, id));
    const keys = new Set(Arr.map(usual, (option) => option.key));
    const older = Arr.filter(
      Arr.map(row.sizes, (size) => choice(row, size, id)),
      (option) => !keys.has(option.key),
    );
    const planned = {
      key: "planned",
      title:
        row.due === null
          ? t("Bez množství", "Без кількості")
          : formatQuantity({ amount: row.due, unit: row.unit }),
      detail: t("Podle seznamu", "За списком"),
      intent: buy(row, { amount: row.due, unit: row.unit }, id()),
    };
    return { planned: row.due === 0 ? undefined : planned, usual, older };
  };

/** The custom package form (L5). */
export interface PackageDraft {
  readonly count: string;
  readonly contents: string;
  readonly unit: string;
  readonly label: string;
}

const packagePattern = /^(\d+) × (.+) (\S+)$/u;

/** A draft for the custom form, starting from the outstanding need or an older package. */
export const packageDraft =
  (size: Pick<Buy, "amount" | "unit" | "label"> | undefined) =>
  (row: Row): PackageDraft => {
    const label = size?.label ?? "";
    const match = packagePattern.exec(label);
    const count = match?.[1];
    const contents = match?.[2];
    const unit = match?.[3];
    if (size !== undefined && count !== undefined && contents !== undefined && unit !== undefined)
      return { count, contents, unit, label: "" };
    const amount = size === undefined ? row.due : size.amount;
    return {
      count: "1",
      contents: amount === null ? "" : formatNumber(amount),
      unit: size?.unit ?? row.unit,
      label,
    };
  };

export type Checked<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly error: string };

/** The total a package draft stands for, or why it is invalid. */
export function packageTotal(draft: PackageDraft): Checked<number | null> {
  const count = Number(draft.count);
  if (!Number.isInteger(count) || count < 1)
    return {
      ok: false,
      error: t("Počet musí být celé číslo.", "Кількість має бути цілим числом."),
    };
  const contents = parseAmount(draft.contents);
  if (Option.isNone(contents))
    return { ok: false, error: t("Obsah musí být číslo.", "Вміст має бути числом.") };
  const value = contents.value;
  return { ok: true, value: value === null ? null : Number((value * count).toFixed(9)) };
}

/** Records a custom package. The relationship applies to this item only. */
export function customPurchase(input: {
  readonly row: Row;
  readonly draft: PackageDraft;
  readonly id: () => string;
}): Checked<BuyIntent> {
  const { row, draft, id } = input;
  const total = packageTotal(draft);
  if (!total.ok) return total;
  const contents = Option.getOrNull(parseAmount(draft.contents));
  const unit = total.value === null ? "" : Str.trim(draft.unit);
  const name = Str.trim(draft.label);
  const counted =
    Number(draft.count) > 1 ? `${draft.count} × ${formatQuantity({ amount: contents, unit })}` : "";
  const label = name === "" ? counted : name;
  return {
    ok: true,
    value: buy(row, { amount: total.value, unit, label: label === "" ? undefined : label }, id()),
  };
}

/** Undo restores the need and discards that route observation. */
export const undo = (purchase: Pick<Buy, "purchase">): Intent => ({
  kind: "undo",
  purchase: purchase.purchase,
});
