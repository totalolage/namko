import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { ingredientNamed } from "../../../../../packages/core/src/ingredient-lookup";
import type { UnitSource } from "../../../../../packages/core/src/unit-lookup";
import { t } from "../../locale";
import type { Intent, Row } from "../core";
import { formatNumber, matchesQuery, parseAmount } from "../format";
import { param } from "../params";
import { pieceUnit, resolveUnit } from "../units/units";
import type { Checked } from "./purchase";

/** A typed item (L2) or a row being edited (L3). Fields stay as typed until saved. */
export interface ItemDraft {
  readonly name: string;
  readonly amount: string;
  readonly unit: string;
}

export const emptyDraft: ItemDraft = { name: "", amount: "", unit: "" };

/** A new item starts as one piece. Clearing the amount still records an unmeasured need. */
export const newItemDraft: ItemDraft = { name: "", amount: "1", unit: pieceUnit };

/** A known household item offered while typing. */
export interface Suggestion {
  readonly item: string;
  readonly name: string;
}

/** Household items whose names match the typed text. The app ships no catalog. */
export const suggestions = (query: string) => (catalog: ReadonlyMap<string, string>) => {
  if (Str.trim(query) === "") return [];
  const matches = Arr.filter(Array.from(catalog), ([, name]) => matchesQuery(query)(name));
  return Arr.map(Arr.take(matches, 5), ([item, name]): Suggestion => ({ item, name }));
};

/** Matches to offer while the name is typed. None once a household item is chosen. */
export const pendingMatches =
  (input: { readonly chosen: string | undefined; readonly draft: ItemDraft }) =>
  (catalog: ReadonlyMap<string, string>) =>
    input.chosen === undefined ? suggestions(input.draft.name)(catalog) : [];

/**
 * A draft prefilled from route params, such as a past purchase re-added from history. A route
 * naming no quantity starts as one piece; a named one stays as given, even when unmeasured.
 */
export const draftFromParams = (params: {
  readonly name?: string | string[];
  readonly amount?: string | string[];
  readonly unit?: string | string[];
}): ItemDraft =>
  params.amount === undefined && params.unit === undefined
    ? { ...newItemDraft, name: param(params.name) }
    : { name: param(params.name), amount: param(params.amount), unit: param(params.unit) };

function quantity(
  draft: ItemDraft,
  units?: UnitSource | undefined,
): Checked<{ amount: number | null; unit: string }> {
  const amount = parseAmount(draft.amount);
  if (Option.isNone(amount))
    return { ok: false, error: t("Množství musí být číslo.", "Кількість має бути числом.") };
  const unit = units === undefined ? Str.trim(draft.unit) : resolveUnit(units)(draft.unit);
  return { ok: true, value: { amount: amount.value, unit: amount.value === null ? "" : unit } };
}

/** The trimmed household name, or why it cannot name an item. */
export function itemName(draft: ItemDraft): Checked<string> {
  const name = Str.trim(draft.name);
  if (name === "")
    return { ok: false, error: t("Zadejte název položky.", "Введіть назву товару.") };
  if (name.length > 256)
    return { ok: false, error: t("Název je příliš dlouhý.", "Назва задовга.") };
  return { ok: true, value: name };
}

/**
 * Adds an item. An exact name match reuses the household item, anything else creates
 * one. Adding to an item already listed in the same unit increases that need.
 */
export function addIntent(input: {
  readonly draft: ItemDraft;
  readonly catalog: ReadonlyMap<string, string>;
  readonly id: () => string;
  readonly chosen: string | undefined;
  readonly units?: UnitSource | undefined;
}): Checked<Intent> {
  const { draft, catalog, id, chosen, units } = input;
  const named = itemName(draft);
  if (!named.ok) return named;
  const name = named.value;
  const size = quantity(draft, units);
  if (!size.ok) return size;
  const item = matchedItem({ catalog, chosen, name }) ?? id();
  return { ok: true, value: { kind: "add", item, name, ...size.value } };
}

export function matchedItem({
  catalog,
  chosen,
  name,
}: {
  readonly catalog: ReadonlyMap<string, string>;
  readonly chosen: string | undefined;
  readonly name: string;
}) {
  return chosen ?? ingredientNamed(name)(catalog) ?? undefined;
}

/** The editor's starting values for a row. */
export const draftOf = (row: Row): ItemDraft => ({
  name: row.name,
  amount: row.amount === null ? "" : formatNumber(row.amount),
  unit: row.unit,
});

type Edit = ItemDraft & {
  readonly detached?: boolean | undefined;
  /** Values shown when editing began, before concurrent household changes. */
  readonly baseline?: ItemDraft | undefined;
  readonly units?: UnitSource | undefined;
};

function sameQuantity(
  change: SetChange,
  baseline: ItemDraft | undefined,
  rowUnit: string,
  units: UnitSource | undefined,
): boolean {
  if (baseline === undefined) return false;
  const base = quantity(baseline, Str.trim(baseline.unit) === rowUnit ? undefined : units);
  return base.ok && base.value.amount === change.amount && base.value.unit === change.unit;
}

/** A metadata-only `set` leaves the trip's quantity alone, even if someone else changed it. */
function sameUnit(draft: Edit, row: Row, change: SetChange): readonly Intent[] {
  const { amount, unit, name } = change;
  const baseline = draft.baseline ?? (name === row.name ? undefined : draftOf(row));
  const unchanged = sameQuantity(change, baseline, row.unit, draft.units);
  if (unchanged && name === row.name) return [];
  const edit: Intent = { kind: "set", item: row.item, unit, amount, ...rename(name, row) };
  return unchanged ? [{ ...edit, photoOnly: true }] : [edit];
}

interface SetChange {
  readonly name: string;
  readonly amount: number | null;
  readonly unit: string;
}

const rename = (name: string, row: Row) => (name === row.name ? {} : { name });

/** A unit change replaces the row in the new unit and renames the item on its own. */
function moveQuantity(row: Row, change: SetChange, detached: boolean): readonly Intent[] {
  const { amount, unit, name } = change;
  const renamed: readonly Intent[] =
    name === row.name ? [] : [{ kind: "set", item: row.item, unit, amount, name, photoOnly: true }];
  const additions: readonly Intent[] = [
    { kind: "add", item: row.item, name, unit, amount },
    ...renamed,
  ];
  return detached ? additions : [removeIntent(row), ...additions];
}

/**
 * Saves the editor. The name changes the household item everywhere; the amount and
 * unit change only this trip's row.
 */
export const editIntents =
  (draft: Edit) =>
  (row: Row): Checked<readonly Intent[]> => {
    const name = itemName(draft);
    if (!name.ok) return name;
    const size = quantity(draft, Str.trim(draft.unit) === row.unit ? undefined : draft.units);
    if (!size.ok) return size;
    // A concurrent rename survives when this shopper only edits the amount.
    const untouchedName =
      draft.baseline !== undefined && Str.trim(draft.baseline.name) === name.value;
    const change = {
      ...size.value,
      name: untouchedName ? row.name : name.value,
    };
    return {
      ok: true,
      value:
        change.unit === row.unit && draft.detached !== true
          ? sameUnit(draft, row, change)
          : moveQuantity(row, change, draft.detached === true),
    };
  };

export const removeIntent = (row: Pick<Row, "item" | "unit">): Intent => ({
  kind: "remove",
  item: row.item,
  unit: row.unit,
});
