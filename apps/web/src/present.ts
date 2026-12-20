import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Str from "effect/String";
import { ingredientLookup } from "../../../packages/core/src/ingredient-lookup";
import { pieceUnit } from "../../../packages/core/src/item-units";
import { type Buy, project, type Row } from "../../../packages/core/src/list";
import { quantityFormatter, languageTag as tagOf } from "../../../packages/core/src/locale";
import { type Operation, packUnit } from "../../../packages/core/src/operations";
import { baseAmount } from "../../../packages/core/src/stock";
import { measure, type UnitCatalog, unitLabel } from "../../../packages/core/src/unit-catalog";
import { locale, t } from "./locale";

export type { Buy, Row } from "../../../packages/core/src/list";

export type Projection = ReturnType<typeof project>;
export type Need = Projection["kitchen"][number];
export type Batch = Projection["plan"][number];
export type Recipe = Projection["recipes"][number];

export const projection = (operations: readonly Operation[]): Projection => project(operations);

// Formatting reads the locale on each call, so text always follows the active language.
/** The active language's BCP 47 tag. */
export const languageTag = () => tagOf(locale);

/** A plain number in the active language's notation. */
export const numberText = quantityFormatter(() => locale);
const lower = (text: string) => Str.toLocaleLowerCase(locale)(text);

/** Plural forms keyed by CLDR category. `other` covers any category left out. */
export type Forms = Readonly<Partial<Record<Intl.LDMLPluralRule, string>>> & {
  readonly other: string;
};
const rules = {
  cs: new Intl.PluralRules(tagOf("cs")),
  uk: new Intl.PluralRules(tagOf("uk")),
} as const;

/** A count with its paired Czech and Ukrainian plural forms; `#` stands for the formatted number. */
export const plural = (counted: {
  readonly count: number;
  readonly cs: Forms;
  readonly uk: Forms;
}) => {
  const forms = locale === "uk" ? counted.uk : counted.cs;
  const form = forms[rules[locale].select(counted.count)] ?? forms.other;
  return Str.replaceAll("#", numberText(counted.count))(form);
};

/** Case-insensitive search text. */
export const fold = (text: string) => lower(Str.trim(text));

export interface Quantity {
  readonly amount: number | null;
  readonly unit: string;
}

/** A unit in the form its amount calls for. No unit has no text. */
export const unitText =
  (units: UnitCatalog) =>
  ({ amount, unit }: Quantity) =>
    unit === "" ? "" : unitLabel(units, unit, amount);

/** An unmeasured amount has no text, so a plain name always reads on its own. */
export const amountText = (units: UnitCatalog) => (quantity: Quantity) => {
  if (quantity.amount === null) return "";
  return Str.trim(`${numberText(quantity.amount)} ${unitText(units)(quantity)}`);
};

export const tasteText = () => t("Podle chuti", "За смаком");

/** Plain countable things: the count alone reads on the list. */
export { packUnit, pieceUnit };

/** One pack's contents, as a shopper picks it. */
export interface PackSize {
  readonly amount: number;
  readonly unit: string;
}

/** "2 × 1 l" for packs with known contents, otherwise the amount itself. */
const boughtText =
  (units: UnitCatalog) =>
  (buy: Quantity & { readonly pack?: PackSize | undefined }): string =>
    buy.pack === undefined || buy.amount === null
      ? amountText(units)(buy)
      : `${numberText(buy.amount)} × ${amountText(units)(buy.pack)}`;

export const sizeText =
  (units: UnitCatalog) =>
  (
    buy: Pick<Buy, "amount" | "unit" | "label"> & { readonly pack?: PackSize | undefined },
  ): string => {
    const total = boughtText(units)(buy);
    if (buy.label === undefined) return total;
    return total === "" ? buy.label : `${buy.label} · ${total}`;
  };

/** What a normal tap on a row's checkbox records. */
export type Tap =
  | {
      readonly kind: "buy";
      readonly amount: number;
      readonly unit: string;
      readonly label: string | null;
    }
  | { readonly kind: "picker" | "pack" };

/** Packs ask for their contents; pieces and single usual sizes record at once. */
export const tap = (row: Row): Tap => {
  if (row.unit === packUnit) return { kind: "pack" };
  if (row.due === null || row.due <= 0) return { kind: "picker" };
  if (row.unit === pieceUnit) return { kind: "buy", amount: row.due, unit: row.unit, label: null };
  const [first, second] = row.usual;
  if (second !== undefined) return { kind: "picker" };
  if (first !== undefined)
    return { kind: "buy", amount: first.amount, unit: first.unit, label: first.label ?? null };
  return { kind: "buy", amount: row.due, unit: row.unit, label: null };
};

/** Pieces read as a bare count, and a single piece needs no count at all. */
const needText = (units: UnitCatalog) => (row: Pick<Row, "due" | "unit">) => {
  if (row.unit !== pieceUnit || row.due === null)
    return amountText(units)({ ...row, amount: row.due });
  return row.due === 1 ? "" : numberText(row.due);
};

/** "1 l zbývá · 12-pack · 12 l obvykle" when a single usual size differs from the need. */
export const rowDetail = (units: UnitCatalog) => (row: Row) => {
  const need = needText(units)(row);
  if (row.unit === pieceUnit || row.unit === packUnit) return need;
  const [usual, competing] = row.usual;
  if (usual === undefined || competing !== undefined || usual.amount === row.due) return need;
  const size = sizeText(units)(usual);
  return need === ""
    ? t(`${size} obvykle`, `${size} зазвичай`)
    : t(`${need} zbývá · ${size} obvykle`, `${need} залишилося · ${size} зазвичай`);
};

const rowKey = (row: Pick<Row, "item" | "unit">) => `${row.item}\u0000${row.unit}`;

/** Whether two amounts of one item count in units that convert to each other. */
export const sameMeasure =
  (units: UnitCatalog) => (a: Pick<Row, "item" | "unit">, b: Pick<Row, "item" | "unit">) =>
    a.item === b.item &&
    measure(units, a.item, a.unit).base === measure(units, b.item, b.unit).base;

/** Purchases of one row in the current trip, oldest first. */
export const boughtNow = (input: {
  readonly shop: Pick<Projection, "purchases" | "rows" | "trip" | "units">;
  readonly row: Pick<Row, "item" | "unit" | "amount">;
}) => {
  const { shop, row } = input;
  const same = sameMeasure(shop.units);
  if (row.amount !== null)
    return Arr.filter(shop.purchases, (b) => b.trip === shop.trip && same(b, row));
  const measured = Arr.filter(shop.rows, (r) => r.item === row.item && r.amount !== null);
  return Arr.filter(
    shop.purchases,
    (b) => b.trip === shop.trip && b.item === row.item && !Arr.some(measured, (m) => same(b, m)),
  );
};

/** Rows in the shopper's order: the next purchase is the last outstanding row. */
export const split = (rows: readonly Row[]) => ({
  outstanding: Arr.filter(rows, (row) => !row.done),
  bought: Arr.filter(rows, (row) => row.done),
});

/** The trip-local index an explicit up or down step moves a row to, or null at an edge. */
export const moveIndex = (input: {
  readonly rows: readonly Row[];
  readonly row: Pick<Row, "item" | "unit">;
  readonly step: -1 | 1;
}) => {
  const index = Option.getOrElse(
    Arr.findFirstIndex(input.rows, (other) => rowKey(other) === rowKey(input.row)),
    () => -1,
  );
  const target = index + input.step;
  return index < 0 || target < 0 || target >= input.rows.length ? null : target;
};

const exact: Readonly<Record<string, readonly [base: string, factor: number]>> = {
  g: ["g", 1],
  kg: ["g", 1000],
  ml: ["ml", 1],
  dl: ["ml", 100],
  l: ["ml", 1000],
};
const larger: Readonly<Record<string, string>> = { g: "kg", ml: "l" };

/** Combine only exactly convertible units: 500 g + 1 kg + 3 ks reads 1,5 kg + 3 ks. */
export const combine = (units: UnitCatalog) => (quantities: ReadonlyArray<Quantity>) => {
  const text = amountText(units);
  const totals = new Map<string, { amount: number; given: Set<string> }>();
  for (const { amount, unit } of quantities) {
    if (amount === null) continue;
    const [base, factor] = exact[Str.toLowerCase(unit)] ?? [unit, 1];
    const total = totals.get(base) ?? { amount: 0, given: new Set<string>() };
    total.amount += amount * factor;
    total.given.add(unit);
    totals.set(base, total);
  }
  const parts = Arr.map([...totals.entries()], ([base, { amount, given }]) => {
    const large = larger[base];
    const factor = large === undefined ? 1 : (exact[large]?.[1] ?? 1);
    if (large === undefined || !(given.has(large) || amount >= factor))
      return text({ amount, unit: base });
    return text({ amount: Number((amount / factor).toFixed(6)), unit: large });
  });
  return Arr.join(parts, " + ");
};

/** Kitchen check rows grouped by household item. */
export const groupNeeds = (units: UnitCatalog) => (needs: readonly Need[]) => {
  const groups = new Map<string, Need[]>();
  for (const need of needs) groups.set(need.item, [...(groups.get(need.item) ?? []), need]);
  return Arr.map([...groups.values()], (members) => ({
    item: members[0]?.item ?? "",
    name: members[0]?.name ?? "",
    needs: members,
    total: combine(units)(members),
  }));
};

export { baseAmount, defaultShare } from "../../../packages/core/src/stock";

/** Confirm a kitchen need: the full list total keeps non-recipe amounts and replaces the share. */
export const checkIntent = (input: { readonly need: Need; readonly share: number | null }) => ({
  kind: "check" as const,
  item: input.need.item,
  name: input.need.name,
  unit: input.need.unit,
  amount: input.share === null ? input.need.current : baseAmount(input.need) + input.share,
  share: input.share,
  expected: input.need.amount,
});

/** Parse a typed amount. Empty means unmeasured; anything else must be a finite, non-negative number. */
export const parseAmount = (text: string): number | null | "invalid" => {
  const trimmed = Str.replace(",", ".")(Str.trim(text));
  if (trimmed === "") return null;
  const value = Number(trimmed);
  return Number.isFinite(value) && value >= 0 && value <= 1e9 ? value : "invalid";
};

export const amountInput = (amount: number | null) =>
  amount === null ? "" : Str.replace(".", ",")(String(amount));

/** Household items whose name contains the typed text, prefix matches first. */
export const suggest = (input: {
  readonly catalog: ReadonlyMap<string, string>;
  readonly text: string;
  readonly aliases?: ReadonlyMap<string, readonly string[]> | undefined;
}) => {
  const query = fold(input.text);
  if (query === "") return [];
  const namesOf = (item: string, name: string): readonly string[] => {
    const extra = input.aliases?.get(item);
    return extra === undefined ? [name] : [name, ...extra];
  };
  const matches = Arr.filter([...input.catalog.entries()], ([item, name]) =>
    Arr.some(namesOf(item, name), (candidate) => Str.includes(query)(lower(candidate))),
  );
  const rank = (item: string, name: string) =>
    Arr.some(namesOf(item, name), (candidate) => Str.startsWith(query)(lower(candidate))) ? 0 : 1;
  type Match = readonly [string, string];
  const byRank = Order.mapInput(Order.Number, (match: Match) => rank(match[0], match[1]));
  const byName: Order.Order<Match> = (a, b) => Str.localeCompare(b[1], [languageTag()])(a[1]);
  const ordered = Arr.sort(matches, Order.combine(byRank, byName));
  return Arr.map(Arr.take(ordered, 6), ([item, name]) => ({ item, name }));
};

export const lookup = (input: {
  readonly catalog: ReadonlyMap<string, string>;
  readonly text: string;
  readonly aliases?: ReadonlyMap<string, readonly string[]> | undefined;
}) => ingredientLookup({ text: input.text, locale, aliases: input.aliases })(input.catalog);

/** The catalog item an exact name refers to, ignoring case (including localized aliases). */
export const itemNamed = (input: {
  readonly catalog: ReadonlyMap<string, string>;
  readonly name: string;
  readonly aliases?: ReadonlyMap<string, readonly string[]> | undefined;
}) => {
  const wanted = fold(input.name);
  for (const [item, known] of input.catalog) {
    if (lower(known) === wanted) return item;
    const extra = input.aliases?.get(item);
    if (extra !== undefined && Arr.some(extra, (alias) => lower(alias) === wanted)) return item;
  }
  return null;
};

/** Past purchases newest first, one per item and size, filtered by name. Hidden suggestions stay searchable. */
export const pastBuys = (input: {
  readonly shop: Pick<Projection, "purchases" | "catalog">;
  readonly text: string;
}) => {
  const query = fold(input.text);
  const seen = new Set<string>();
  const result: { readonly buy: Buy; readonly name: string }[] = [];
  for (const buy of Arr.reverse(input.shop.purchases)) {
    const name = input.shop.catalog.get(buy.item) ?? buy.item;
    const key = `${buy.item}\u0000${buy.unit}\u0000${buy.amount}\u0000${buy.label ?? ""}`;
    if (seen.has(key) || !Str.includes(query)(lower(name))) continue;
    seen.add(key);
    result.push({ buy, name });
  }
  return result;
};

export type Shopping = "idle" | "shopping" | "finished";

/** Joining or ticking makes a shopper; editing alone does not. */
export const shopping = (input: {
  readonly shop: Pick<Projection, "participants" | "finished">;
  readonly me: string;
}): Shopping => {
  if (input.shop.finished.includes(input.me)) return "finished";
  return input.shop.participants.includes(input.me) ? "shopping" : "idle";
};

/** A finish recorded locally that the server has not acknowledged yet (S2). */
export const pendingClosure = (input: {
  readonly operations: readonly Operation[];
  readonly pending: number;
}) =>
  input.pending > 0 &&
  Arr.some(input.operations.slice(-input.pending), (operation) => operation.kind === "finish");

export const multipliers = [0.5, 1, 1.5, 2, 3] as const;

export const multiplierText = (multiplier: number) =>
  multiplier === 0.5 ? "½×" : `${numberText(multiplier)}×`;
