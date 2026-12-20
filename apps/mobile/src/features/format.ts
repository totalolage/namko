import * as Option from "effect/Option";
import * as Str from "effect/String";
import { searchKey } from "../../../../packages/core/src/ingredient-lookup";
import { quantityFormatter } from "../../../../packages/core/src/locale";
import { locale } from "../locale";

export const formatNumber = quantityFormatter(locale);

/** A quantity with its unit. Unmeasured needs render as an empty string. */
export function formatQuantity(quantity: {
  readonly amount: number | null;
  readonly unit: string;
}) {
  if (quantity.amount === null) return "";
  return Str.trim(`${formatNumber(quantity.amount)} ${quantity.unit}`);
}

/** A pack count with the contents of one pack, such as "2 × 500 g". */
export function formatPacks(packs: {
  readonly count: number;
  readonly pack: { readonly amount: number; readonly unit: string };
}) {
  return `${formatNumber(packs.count)} × ${formatQuantity(packs.pack)}`;
}

/** The package label a household chose, the packs it counted, or the amount it stands for. */
export function formatPurchase(purchase: {
  readonly amount: number | null;
  readonly unit: string;
  readonly label?: string | undefined;
  readonly pack?: { readonly amount: number; readonly unit: string } | undefined;
}) {
  if (purchase.pack !== undefined && purchase.amount !== null)
    return formatPacks({ count: purchase.amount, pack: purchase.pack });
  const quantity = formatQuantity(purchase);
  if (purchase.label === undefined || purchase.label === quantity) return quantity;
  return quantity === "" ? purchase.label : `${purchase.label} · ${quantity}`;
}

/**
 * Reads a typed amount. Blank means unmeasured (`Some(null)`), text that is not a
 * finite amount between 0 and 1e9 is `None` so the form can keep the draft.
 */
export function parseAmount(text: string): Option.Option<number | null> {
  const trimmed = Str.trim(text);
  if (trimmed === "") return Option.some(null);
  const value = Number(Str.replaceAll(" ", "")(Str.replace(",", ".")(trimmed)));
  return Number.isFinite(value) && value >= 0 && value <= 1e9 ? Option.some(value) : Option.none();
}

/** A typed amount as a number, or null while it is blank or invalid. */
export const amountValue = (text: string) => Option.getOrNull(parseAmount(text));

export { searchKey } from "../../../../packages/core/src/ingredient-lookup";

/** Whether a name matches a search query. An empty query matches everything. */
export const matchesQuery = (query: string) => (name: string) =>
  Str.includes(searchKey(query))(searchKey(name));
