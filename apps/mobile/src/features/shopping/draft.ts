import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { t } from "../../locale";
import type { Intent, Row } from "../core";
import { formatNumber, matchesQuery, parseAmount, searchKey } from "../format";
import { param } from "../params";
import { rowKey } from "./list-view";
import type { Checked } from "./purchase";

/** A typed item (L2) or a row being edited (L3). Fields stay as typed until saved. */
export interface ItemDraft {
  readonly name: string;
  readonly amount: string;
  readonly unit: string;
}

export const emptyDraft: ItemDraft = { name: "", amount: "", unit: "" };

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

/** A draft prefilled from route params, such as a past purchase re-added from history. */
export const draftFromParams = (params: {
  readonly name?: string | string[];
  readonly amount?: string | string[];
  readonly unit?: string | string[];
}): ItemDraft => ({
  name: param(params.name),
  amount: param(params.amount),
  unit: param(params.unit),
});

function quantity(draft: ItemDraft): Checked<{ amount: number | null; unit: string }> {
  const amount = parseAmount(draft.amount);
  if (Option.isNone(amount))
    return { ok: false, error: t("Množství musí být číslo.", "Кількість має бути числом.") };
  const unit = Str.trim(draft.unit);
  return { ok: true, value: { amount: amount.value, unit: amount.value === null ? "" : unit } };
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
}): Checked<Intent> {
  const { draft, catalog, id, chosen } = input;
  const name = Str.trim(draft.name);
  if (name === "")
    return { ok: false, error: t("Zadejte název položky.", "Введіть назву товару.") };
  if (name.length > 256)
    return { ok: false, error: t("Název je příliš dlouhý.", "Назва задовга.") };
  const size = quantity(draft);
  if (!size.ok) return size;
  const existing = Arr.findFirst(
    Array.from(catalog),
    ([, known]) => searchKey(known) === searchKey(name),
  );
  const item =
    chosen ??
    existing.pipe(
      Option.map(([known]) => known),
      Option.getOrElse(id),
    );
  return { ok: true, value: { kind: "add", item, name, ...size.value } };
}

/** The editor's starting values for a row. */
export const draftOf = (row: Row): ItemDraft => ({
  name: row.name,
  amount: row.amount === null ? "" : formatNumber(row.amount),
  unit: row.unit,
});

/** Saves an edited amount. A unit change replaces the row in the new unit. */
export const editIntents =
  (draft: ItemDraft & { readonly photoBaseline?: ItemDraft | undefined }) =>
  (row: Row): Checked<readonly Intent[]> => {
    const size = quantity(draft);
    if (!size.ok) return size;
    const { amount, unit } = size.value;
    if (unit === row.unit) {
      const edit: Intent = { kind: "set", item: row.item, unit, amount };
      const photoOnly =
        draft.amount === draft.photoBaseline?.amount && draft.unit === draft.photoBaseline.unit;
      return { ok: true, value: [photoOnly ? { ...edit, photoOnly: true } : edit] };
    }
    return {
      ok: true,
      value: [
        { kind: "remove", item: row.item, unit: row.unit },
        { kind: "add", item: row.item, name: row.name, unit, amount },
      ],
    };
  };

/**
 * Names a newly queued photo on the intents that add or set an item, so a photo saves with
 * the quantity it was chosen beside, even when the quantity is unchanged.
 */
export const withItemPhoto =
  (photo: string) =>
  (intents: readonly Intent[]): readonly Intent[] =>
    Arr.map(intents, (intent) =>
      intent.kind === "add" || intent.kind === "set" ? { ...intent, itemPhoto: photo } : intent,
    );

export const removeIntent = (row: Pick<Row, "item" | "unit">): Intent => ({
  kind: "remove",
  item: row.item,
  unit: row.unit,
});

/**
 * Moves an unchecked row one place up or down among unchecked rows for this trip only.
 * Returns nothing at either end.
 */
export function moveIntent(input: {
  readonly rows: readonly Row[];
  readonly row: Row;
  readonly direction: "up" | "down";
}): Option.Option<Intent> {
  const { rows, row, direction } = input;
  const outstanding = Arr.filter(rows, (r) => !r.done);
  const position = Arr.findFirstIndex(outstanding, (r) => rowKey(r) === rowKey(row));
  const neighbour = Option.flatMap(position, (at) =>
    Arr.get(outstanding, direction === "up" ? at - 1 : at + 1),
  );
  return Option.flatMap(neighbour, (target) =>
    Option.map(
      Arr.findFirstIndex(rows, (r) => rowKey(r) === rowKey(target)),
      (index): Intent => ({ kind: "move", item: row.item, index }),
    ),
  );
}
