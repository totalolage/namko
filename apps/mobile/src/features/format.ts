import * as Option from "effect/Option";
import * as Str from "effect/String";

const numbers = new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 3 });

/** Czech decimal and grouping, such as 1,5 or 1 500. */
export const formatNumber = (value: number) => numbers.format(value);

/** A quantity with its unit. Unmeasured needs render as an empty string. */
export function formatQuantity(quantity: {
  readonly amount: number | null;
  readonly unit: string;
}) {
  if (quantity.amount === null) return "";
  return Str.trim(`${formatNumber(quantity.amount)} ${quantity.unit}`);
}

/** The package label a household chose, or the amount it stands for. */
export function formatPurchase(purchase: {
  readonly amount: number | null;
  readonly unit: string;
  readonly label?: string | undefined;
}) {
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

/** Lowercases and strips diacritics so "mle" finds "Mléko". */
export const searchKey = (text: string) =>
  Str.toLowerCase(Str.replace(/\p{Diacritic}/gu, "")(Str.normalize("NFD")(Str.trim(text))));

/** Whether a name matches a search query. An empty query matches everything. */
export const matchesQuery = (query: string) => (name: string) =>
  Str.includes(searchKey(query))(searchKey(name));
