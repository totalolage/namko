import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import type { UnitSource } from "../../../../../packages/core/src/unit-lookup";
import { t } from "../../locale";
import type { Buy, Intent, Row } from "../core";
import { formatNumber, formatPurchase, formatQuantity, parseAmount } from "../format";
import { param } from "../params";
import { resolveUnit } from "../units/units";

type BuyIntent = Extract<Intent, { kind: "buy" }>;

const MAX_AMOUNT = 1e9;
const MAX_LABEL = 256;
const countPattern = /^\d+$/u;
const countedPackPattern = /^(\d+)\s*×\s*(.+?)\s+(\S+)$/u;
const unitlessPackPattern = /^(\d+)\s*×\s*(.+)$/u;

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

function sizeKey(size: Pick<Buy, "amount" | "unit" | "label">) {
  return `${size.amount}\u0000${size.unit}\u0000${size.label ?? ""}`;
}

/** A purchase the shopper can record with one tap. */
export interface PurchaseChoice {
  readonly key: string;
  readonly title: string;
  readonly detail: string;
  readonly intent: BuyIntent;
}

/** A normal tap records the listed outstanding amount, or returns undefined when unmeasured. */
export const tap =
  (id: () => string) =>
  (row: Row): BuyIntent | undefined =>
    row.due === null || row.due <= 0
      ? undefined
      : buy(row, { amount: row.due, unit: row.unit }, id());

function choice(row: Row, size: Row["sizes"][number], id: () => string): PurchaseChoice {
  const quantity = formatQuantity(size);
  const label = Str.trim(size.label ?? "");
  const title = quantity === "" ? label : quantity;
  const detail = quantity !== "" && label !== "" && label !== quantity ? label : "";
  return {
    key: sizeKey(size),
    title,
    detail,
    intent: buy(row, size, id()),
  };
}

/** The size picker (L4): one-tap usual shortcuts and the listed outstanding amount. */
export interface PurchaseOptions {
  readonly planned: PurchaseChoice | undefined;
  readonly usual: readonly PurchaseChoice[];
}

export const purchaseOptions =
  (id: () => string) =>
  (row: Row): PurchaseOptions => {
    const usual = Arr.map(row.usual, (size) => choice(row, size, id));
    const intent = tap(id)(row);
    const planned: PurchaseChoice | undefined =
      intent === undefined || row.due === null
        ? undefined
        : {
            key: "planned",
            title: formatQuantity({ amount: row.due, unit: row.unit }),
            detail: t("Podle seznamu", "За списком"),
            intent,
          };
    return { planned, usual };
  };

/** The custom package form (L5). */
export interface PackageDraft {
  readonly count: string;
  readonly contents: string;
  readonly unit: string;
  readonly label: string;
}

/** An earlier pack shown as a quick-prefill chip in the custom quantity sheet. */
export interface EarlierPack {
  readonly key: string;
  readonly label: string;
  readonly draft: PackageDraft;
}

/** Parses a positive integer pack count within protocol bounds. */
export function parseCount(text: string): Option.Option<number> {
  const trimmed = Str.trim(text);
  if (!countPattern.test(trimmed)) return Option.none();
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value >= 1 && value <= MAX_AMOUNT
    ? Option.some(value)
    : Option.none();
}

/** Whether decrementing the pack count is allowed. */
export const canDecrement = (count: string): boolean =>
  Option.match(parseCount(count), { onNone: () => false, onSome: (value) => value > 1 });

/** Steps the pack count by one, clamping invalid or out-of-range inputs safely. */
export const stepCount =
  (delta: 1 | -1) =>
  (count: string): string => {
    const base = Option.getOrElse(parseCount(count), () => 0);
    return String(Math.min(MAX_AMOUNT, Math.max(1, base + delta)));
  };

function parsePositiveAmount(text: string): Option.Option<number> {
  const parsed = parseAmount(text);
  if (Option.isNone(parsed) || parsed.value === null || parsed.value <= 0) return Option.none();
  return Option.some(parsed.value);
}

function packDraftFromMatch(
  size: Pick<Buy, "amount" | "unit">,
  rawCount: string | undefined,
  rawContents: string | undefined,
  unit: string | undefined,
): Option.Option<PackageDraft> {
  if (
    rawCount === undefined ||
    rawContents === undefined ||
    unit === undefined ||
    unit !== Str.trim(size.unit)
  )
    return Option.none();
  const count = parseCount(rawCount);
  const contents = parsePositiveAmount(rawContents);
  if (Option.isNone(count) || Option.isNone(contents)) return Option.none();
  if (Number((count.value * contents.value).toFixed(9)) !== Number(size.amount.toFixed(9)))
    return Option.none();
  return Option.some({
    count: String(count.value),
    contents: formatNumber(contents.value),
    unit,
    label: "",
  });
}

function parsePackLabel(size: Pick<Buy, "amount" | "unit" | "label">): Option.Option<PackageDraft> {
  const label = Str.trim(size.label ?? "");
  if (label === "") return Option.none();
  const withUnit = countedPackPattern.exec(label);
  if (withUnit !== null) {
    const [, rawCount, rawContents, unit] = withUnit;
    return packDraftFromMatch(size, rawCount, rawContents, unit);
  }
  if (Str.trim(size.unit) !== "") return Option.none();
  const unitless = unitlessPackPattern.exec(label);
  if (unitless === null) return Option.none();
  const [, rawCount, rawContents] = unitless;
  return packDraftFromMatch(size, rawCount, rawContents, "");
}

function positiveAmount(value: number | null): number | null {
  return value !== null && Number.isFinite(value) && value > 0 && value <= MAX_AMOUNT
    ? value
    : null;
}

function defaultAmount(row: Row): number | null {
  return positiveAmount(row.due) ?? positiveAmount(row.amount);
}

/** A draft for the custom form, starting from the outstanding need or an earlier package. */
export const packageDraft =
  (size: Pick<Buy, "amount" | "unit" | "label"> | undefined) =>
  (row: Row): PackageDraft => {
    const label = Str.trim(size?.label ?? "");
    if (size !== undefined) {
      const parsed = parsePackLabel(size);
      if (Option.isSome(parsed)) return parsed.value;
    }
    const amount = size === undefined ? defaultAmount(row) : positiveAmount(size.amount);
    return {
      count: "1",
      contents: amount === null ? "" : formatNumber(amount),
      unit: size?.unit ?? row.unit,
      label,
    };
  };

function packChipLabel(size: Row["sizes"][number]): string {
  const named = Str.trim(size.label ?? "");
  if (named === "") return formatQuantity(size);
  return Option.isSome(parsePackLabel(size)) ? named : formatPurchase(size);
}

/** Past purchase sizes formatted as quick-prefill chips for the custom sheet. */
export function earlierPacks(row: Row): readonly EarlierPack[] {
  const seen = new Set<string>();
  const packs: EarlierPack[] = [];
  for (const size of row.sizes) {
    if (positiveAmount(size.amount) === null) continue;
    const key = sizeKey(size);
    if (seen.has(key)) continue;
    seen.add(key);
    packs.push({
      key,
      label: packChipLabel(size),
      draft: packageDraft(size)(row),
    });
  }
  return packs;
}

/** Whether the live custom draft currently matches a prefill chip. */
export const packSelected =
  (pack: PackageDraft) =>
  (draft: PackageDraft): boolean => {
    const count = parseCount(draft.count);
    const packCount = parseCount(pack.count);
    if (Option.isNone(count) || Option.isNone(packCount) || count.value !== packCount.value)
      return false;
    const contents = parseAmount(draft.contents);
    const packContents = parseAmount(pack.contents);
    if (
      Option.isNone(contents) ||
      Option.isNone(packContents) ||
      contents.value !== packContents.value
    )
      return false;
    return (
      Str.trim(draft.unit) === Str.trim(pack.unit) && Str.trim(draft.label) === Str.trim(pack.label)
    );
  };

/** Reads an optional prefill size from direct `/custom` route params, guarding invalid amounts. */
export function sizeFromParams(params: {
  readonly amount?: string | string[] | undefined;
  readonly sizeUnit?: string | string[] | undefined;
  readonly label?: string | string[] | undefined;
}): Pick<Buy, "amount" | "unit" | "label"> | undefined {
  if (params.sizeUnit === undefined) return undefined;
  const rawAmount = Str.trim(param(params.amount));
  const unit = Str.trim(param(params.sizeUnit));
  const label = Str.trim(param(params.label));
  const parsed = parsePositiveAmount(rawAmount);
  if (Option.isNone(parsed)) return undefined;
  return label === "" ? { amount: parsed.value, unit } : { amount: parsed.value, unit, label };
}

export type Checked<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly error: string };

function packageLabel(
  draft: PackageDraft,
  count: number,
  contents: number | null,
  unit: string,
): string {
  const name = Str.trim(draft.label);
  if (name !== "") return name;
  return count > 1 && contents !== null
    ? `${count} × ${formatQuantity({ amount: contents, unit })}`
    : "";
}

/** The total a package draft stands for, or why it is invalid. */
export function packageTotal(draft: PackageDraft): Checked<number> {
  const count = parseCount(draft.count);
  if (Option.isNone(count))
    return {
      ok: false,
      error: t("Počet musí být celé číslo.", "Кількість має бути цілим числом."),
    };
  const contents = parseAmount(draft.contents);
  if (Option.isNone(contents))
    return { ok: false, error: t("Obsah musí být číslo.", "Вміст має бути числом.") };
  const value = contents.value;
  if (value === null)
    return { ok: false, error: t("Zadejte obsah balení.", "Введіть вміст упаковки.") };
  if (value === 0)
    return {
      ok: false,
      error: t("Obsah musí být větší než nula.", "Вміст має бути більшим за нуль."),
    };
  const total = Number((value * count.value).toFixed(9));
  if (!Number.isFinite(total) || total <= 0 || total > MAX_AMOUNT)
    return {
      ok: false,
      error: t("Celkové množství je příliš velké.", "Загальна кількість завелика."),
    };
  const unit = Str.trim(draft.unit);
  if (packageLabel(draft, count.value, value, unit).length > MAX_LABEL)
    return { ok: false, error: t("Název je příliš dlouhý.", "Назва задовга.") };
  return { ok: true, value: total };
}

/** Live primary button copy showing the computed total when valid. */
export function purchaseButtonLabel(
  draft: PackageDraft & { readonly units?: UnitSource | undefined },
): string {
  const base = t("Do košíku", "У кошик");
  const total = packageTotal(draft);
  if (!total.ok) return base;
  const unit =
    draft.units === undefined ? Str.trim(draft.unit) : resolveUnit(draft.units)(draft.unit);
  const quantity = formatQuantity({ amount: total.value, unit });
  return quantity === "" ? base : `${base} · ${quantity}`;
}

/** Records a custom package. The relationship applies to this item only. */
export function customPurchase(input: {
  readonly row: Row;
  readonly draft: PackageDraft;
  readonly id: () => string;
  readonly units?: UnitSource | undefined;
}): Checked<BuyIntent> {
  const { row, draft, id, units } = input;
  const total = packageTotal(draft);
  if (!total.ok) return total;
  const count = Option.getOrElse(parseCount(draft.count), () => 1);
  const contents = Option.getOrNull(parseAmount(draft.contents));
  const raw = Str.trim(draft.unit);
  const unit = units === undefined || raw === row.unit ? raw : resolveUnit(units)(raw);
  const label = packageLabel(draft, count, contents, unit);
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
