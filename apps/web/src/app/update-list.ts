import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { itemTranslationAliases } from "../../../../packages/core/src/enrichment";
import { isCupUnit, isPackUnit, permitsContents } from "../../../../packages/core/src/operations";
import { knownPackSizes } from "../../../../packages/core/src/pack-sizes";
import { unitKey } from "../../../../packages/core/src/unit-lookup";
import type { Intent } from "../household";
import { t } from "../locale";
import {
  amountInput,
  itemNamed,
  moveIndex,
  type PackSize,
  parseAmount,
  projection,
  type Row,
  tap,
} from "../present";
import { canonicalUnitNamed } from "../units";
import { EditDelay, stopEditing } from "./autosave";
import { AppDef } from "./def";
import type { Action, PackDraft, UnitLookup } from "./messages";
import { type AppModel, emptyDraft } from "./model";
import { Perform } from "./perform";
import { invalidAmount } from "./recipe-changes";

export const perform = (action: Action) => Perform.make({ action });
export const record = (intent: Intent) => perform({ _tag: "Record", intent });

const findRow = (input: {
  readonly rows: readonly Row[];
  readonly item: string;
  readonly unit: string;
}) =>
  Option.getOrNull(
    Arr.findFirst(input.rows, (row) => row.item === input.item && row.unit === input.unit),
  );

const resolvedUnit = (operations: AppModel["client"]["operations"], value: string) =>
  canonicalUnitNamed(projection(operations).units)(value) ?? value;

/** Reopening or moving the highlight keeps typed text and an expanded catalogue. */
const reopened = (lookup: UnitLookup | null | undefined, active: number): UnitLookup => ({
  active,
  typed: lookup?.typed ?? null,
  more: lookup?.more === true,
});

const showingMore = (lookup: UnitLookup | null | undefined): UnitLookup => ({
  active: lookup?.active ?? -1,
  typed: lookup?.typed ?? null,
  more: true,
});

const submittedDraft = AppDef.update("SubmittedDraft", ($) => {
  const { draft, client } = $.model;
  const name = Str.trim(draft.name);
  if (name === "")
    return $.evolve({ draftError: t("Zadejte název položky.", "Введіть назву товару.") });
  const amount = parseAmount(draft.amount);
  if (amount === "invalid") return $.evolve({ draftError: invalidAmount() });
  const shop = projection(client.operations);
  const aliases = itemTranslationAliases({
    manifest: $.model.enrichment,
    catalog: shop.catalog,
  });
  const item = draft.item ?? itemNamed({ catalog: shop.catalog, name, aliases });
  const unit =
    amount === null || unitKey(draft.unit) === ""
      ? ""
      : (canonicalUnitNamed(shop.units)(draft.unit) ?? Str.trim(draft.unit));
  return $.evolve({ draft: emptyDraft, draftError: null }).run(
    perform({
      _tag: "AddItem",
      item,
      name,
      unit,
      amount,
    }),
  );
});

const openedRow = AppDef.update("OpenedRow", ($, { item, unit }) => {
  const row = findRow({ rows: projection($.model.client.operations).rows, item, unit });
  return row === null
    ? $.model
    : $.evolve({
        row: {
          item,
          unit,
          initial: amountInput(row.amount),
          error: null,
          amount: amountInput(row.amount),
          nextUnit: row.unit,
          unitLookup: null,
        },
      });
});

/** The unit a measured row moves to once its unit field is finished, or null to stay. */
const movedUnit = (row: NonNullable<AppModel["row"]>, amount: number | null) => {
  const next = Str.trim(row.nextUnit ?? row.unit);
  const typing = (row.unitLookup?.typed ?? null) !== null;
  return amount === null || typing || next === row.unit || unitKey(next) === "" ? null : next;
};

export const rowEdit = (model: AppModel) => {
  const row = model.row;
  const current =
    row === null
      ? null
      : findRow({ rows: projection(model.client.operations).rows, item: row.item, unit: row.unit });
  if (row === null || current === null) return { row: null, commands: [] };
  const amount = parseAmount(row.amount);
  if (amount === "invalid") return { row: { ...row, error: invalidAmount() }, commands: [] };
  const origin = { membership: model.client.membership, previous: row };
  const unit = movedUnit(row, amount);
  if (unit !== null && amount !== null)
    return {
      row: { ...row, unit, nextUnit: unit, initial: row.amount, error: null },
      commands: [
        Perform.make({
          action: { _tag: "Record", intent: { kind: "remove", item: row.item, unit: row.unit } },
          origin,
        }),
        Perform.make({
          action: {
            _tag: "Record",
            intent: { kind: "add", item: row.item, name: current.name, unit, amount },
          },
          origin,
        }),
      ],
    };
  if (amount === parseAmount(row.initial)) return { row, commands: [] };
  return {
    row: { ...row, initial: row.amount, error: null },
    commands: [
      Perform.make({
        action: { _tag: "Record", intent: { kind: "set", item: row.item, unit: row.unit, amount } },
        origin,
      }),
    ],
  };
};

const clickedMoveRow = AppDef.update("ClickedMoveRow", ($, { step }) => {
  const row = $.model.row;
  if (row === null) return $.model;
  const index = moveIndex({ rows: projection($.model.client.operations).rows, row, step });
  return index === null ? $.model : $.run(record({ kind: "move", item: row.item, index }));
});

/** Starts at the outstanding count with the latest known contents' unit; new cups start in ml. */
const packDraftFor = (row: Row, known: readonly PackSize[]): PackDraft => ({
  count: amountInput(Math.max(1, Math.ceil(row.due ?? 1))),
  size: "",
  unit: known[0]?.unit ?? (isCupUnit(row.unit) ? "ml" : ""),
  unitLookup: null,
});

const pickerFor = (shop: ReturnType<typeof projection>, row: Row) => {
  if (isPackUnit(row.unit))
    return {
      item: row.item,
      unit: row.unit,
      custom: null,
      older: false,
      pack: packDraftFor(row, knownPackSizes(shop.purchases, row.item, row.unit)),
    };
  const hasChoices =
    (row.due !== null && row.due > 0) || row.usual.length > 0 || row.sizes.length > 0;
  return {
    item: row.item,
    unit: row.unit,
    custom: hasChoices
      ? null
      : { count: "1", size: "", unit: row.unit, unitLookup: null, label: "" },
    older: false,
  };
};

const tappedCheckbox = AppDef.update("TappedCheckbox", ($, { item, unit }) => {
  const shop = projection($.model.client.operations);
  const row = findRow({ rows: shop.rows, item, unit });
  if (row === null || row.done) return $.model;
  const choice = tap(row);
  if (choice.kind !== "buy") return $.evolve({ picker: pickerFor(shop, row), pickerError: null });
  return $.run(
    perform({ _tag: "Buy", item, unit: choice.unit, amount: choice.amount, label: choice.label }),
  );
});

const pickedSize = AppDef.update("PickedSize", ($, { amount, unit, label }) => {
  const picker = $.model.picker;
  if (picker === null) return $.model;
  return $.evolve({ picker: null }).run(
    perform({ _tag: "Buy", item: picker.item, unit, amount, label }),
  );
});

const positiveProduct = (packs: number, size: number): number | null => {
  const total = Number((packs * size).toFixed(6));
  return Number.isFinite(total) && total > 0 && total <= 1e9 ? total : null;
};

const customBuyAmount = (custom: { readonly count: string; readonly size: string }) => {
  const count = parseAmount(custom.count);
  const size = parseAmount(custom.size);
  if (count === "invalid" || size === "invalid" || count === 0 || size === null || size === 0)
    return null;
  const packs = count ?? 1;
  const amount = positiveProduct(packs, size);
  return amount === null ? null : { packs, size, amount };
};

const submittedCustomSize = AppDef.update("SubmittedCustomSize", ($) => {
  const picker = $.model.picker;
  const custom = picker?.custom ?? null;
  if (picker === null || custom === null) return $.model;
  const bought = customBuyAmount(custom);
  if (bought === null)
    return $.evolve({
      pickerError: t(
        "Počet a obsah balení musí být kladná čísla.",
        "Кількість упаковок і вміст мають бути додатними числами.",
      ),
    });
  const rawUnit = Str.trim(custom.unit);
  const resolved =
    rawUnit === picker.unit
      ? rawUnit
      : (canonicalUnitNamed(projection($.model.client.operations).units)(rawUnit) ?? rawUnit);
  const unit = unitKey(resolved) === "" ? "" : resolved;
  const named = Str.trim(custom.label);
  const label =
    named !== ""
      ? named
      : bought.packs > 1
        ? Str.trim(`${bought.packs} × ${amountInput(bought.size)} ${unit}`)
        : null;
  return $.evolve({ picker: null, pickerError: null }).run(
    perform({ _tag: "Buy", item: picker.item, unit, amount: bought.amount, label }),
  );
});

const editingRow =
  (change: (row: NonNullable<AppModel["row"]>) => NonNullable<AppModel["row"]>) =>
  (row: AppModel["row"]) =>
    row === null ? null : change(row);

/** Finishing the unit field moves the row at once; typing alone waits. */
const finishedRowUnit = (model: AppModel, unit: string | undefined) => {
  const row = model.row;
  if (row === null) return { row: null, commands: [] };
  const finished = { ...row, unitLookup: null, nextUnit: unit ?? row.nextUnit ?? row.unit };
  return rowEdit({ ...model, row: finished });
};

/** Leaving the editor finishes every field, including a unit still being typed. */
export const closingRowEdit = (model: AppModel) => finishedRowUnit(model, undefined);

const rowUnitUpdates = {
  UpdatedRowUnit: AppDef.update("UpdatedRowUnit", ($, { value }) =>
    $.evolve({
      row: editingRow((row) => ({
        ...row,
        nextUnit: resolvedUnit($.model.client.operations, value),
        unitLookup: { active: -1, typed: value },
        error: null,
      })),
    }),
  ),
  OpenedRowUnitLookup: AppDef.update("OpenedRowUnitLookup", ($, { active }) =>
    $.evolve({
      row: editingRow((row) => ({ ...row, unitLookup: reopened(row.unitLookup, active) })),
    }),
  ),
  ShowedMoreRowUnits: AppDef.update("ShowedMoreRowUnits", ($) =>
    $.evolve({ row: editingRow((row) => ({ ...row, unitLookup: showingMore(row.unitLookup) })) }),
  ),
  ClosedRowUnitLookup: AppDef.update("ClosedRowUnitLookup", ($) => {
    const edit = finishedRowUnit($.model, undefined);
    return $.evolve({ row: edit.row }).run(...edit.commands);
  }),
  PickedRowUnit: AppDef.update("PickedRowUnit", ($, { unit }) => {
    const edit = finishedRowUnit($.model, unit);
    return $.evolve({ row: edit.row }).run(stopEditing(), ...edit.commands);
  }),
};

const rowUpdates = {
  UpdatedRowAmount: AppDef.update("UpdatedRowAmount", ($, { amount }) =>
    $.evolve({ row: (row) => (row === null ? null : { ...row, amount, error: null }) }).run(
      EditDelay.make({}),
    ),
  ),
  ClickedRemoveRow: AppDef.update("ClickedRemoveRow", ($) => {
    const row = $.model.row;
    if (row === null) return $.model;
    return $.evolve({ row: null }).run(
      stopEditing(),
      record({ kind: "remove", item: row.item, unit: row.unit }),
    );
  }),
  ...rowUnitUpdates,
  ClosedRow: AppDef.update("ClosedRow", ($) => {
    const edit = closingRowEdit($.model);
    return $.evolve({
      row: null,
      notice: edit.row?.error ?? $.model.notice,
    }).run(stopEditing(), ...edit.commands);
  }),
};

const editingCustom =
  (
    change: (
      custom: NonNullable<NonNullable<AppModel["picker"]>["custom"]>,
    ) => NonNullable<NonNullable<AppModel["picker"]>["custom"]>,
  ) =>
  (picker: AppModel["picker"]) =>
    picker === null || picker.custom === null
      ? picker
      : { ...picker, custom: change(picker.custom) };

const updatedDraft = AppDef.update("UpdatedDraft", ($, { field, value }) => {
  if (field === "unit") {
    return $.evolve({
      draft: {
        ...$.model.draft,
        unit: resolvedUnit($.model.client.operations, value),
        unitLookup: { active: -1, typed: value },
      },
      draftError: null,
    });
  }
  if (field !== "name")
    return $.evolve({
      draft: { ...$.model.draft, [field]: value, unitLookup: null },
      draftError: null,
    });
  return $.evolve({
    draft: { ...$.model.draft, item: null, name: value, active: -1, unitLookup: null },
    draftError: null,
  });
});

const draftUpdates = {
  HighlightedDraftMatch: AppDef.update("HighlightedDraftMatch", ($, { active }) =>
    $.evolve({ draft: { ...$.model.draft, active, unitLookup: null } }),
  ),
  UpdatedDraft: updatedDraft,
  OpenedDraftUnitLookup: AppDef.update("OpenedDraftUnitLookup", ($, { active }) =>
    $.evolve({
      draft: {
        ...$.model.draft,
        active: null,
        unitLookup: reopened($.model.draft.unitLookup, active),
      },
    }),
  ),
  ShowedMoreDraftUnits: AppDef.update("ShowedMoreDraftUnits", ($) =>
    $.evolve({ draft: { ...$.model.draft, unitLookup: showingMore($.model.draft.unitLookup) } }),
  ),
  ClosedDraftUnitLookup: AppDef.update("ClosedDraftUnitLookup", ($) =>
    $.evolve({ draft: { ...$.model.draft, unitLookup: null } }),
  ),
  PickedDraftUnit: AppDef.update("PickedDraftUnit", ($, { unit }) =>
    $.evolve({ draft: { ...$.model.draft, unit, unitLookup: null }, draftError: null }),
  ),
  PickedSuggestion: AppDef.update("PickedSuggestion", ($, named) =>
    $.evolve({ draft: { ...$.model.draft, ...named, active: null } }),
  ),
  SubmittedDraft: submittedDraft,
};

const customUpdates = {
  OpenedCustomSize: AppDef.update("OpenedCustomSize", ($, custom) =>
    $.evolve({
      picker: (picker) =>
        picker === null
          ? null
          : {
              ...picker,
              custom: {
                count: custom.count,
                size: custom.size,
                unit: custom.unit,
                unitLookup: null,
                label: custom.label,
              },
            },
    }),
  ),
  UpdatedCustomSize: AppDef.update("UpdatedCustomSize", ($, { field, value }) =>
    $.evolve({
      picker: editingCustom((custom) =>
        field === "unit"
          ? {
              ...custom,
              unit: resolvedUnit($.model.client.operations, value),
              unitLookup: { active: -1, typed: value },
            }
          : { ...custom, [field]: value, unitLookup: null },
      ),
      pickerError: null,
    }),
  ),
  OpenedCustomUnitLookup: AppDef.update("OpenedCustomUnitLookup", ($, { active }) =>
    $.evolve({
      picker: editingCustom((custom) => ({
        ...custom,
        unitLookup: { active, typed: custom.unitLookup?.typed ?? null },
      })),
    }),
  ),
  ClosedCustomUnitLookup: AppDef.update("ClosedCustomUnitLookup", ($) =>
    $.evolve({ picker: editingCustom((custom) => ({ ...custom, unitLookup: null })) }),
  ),
  PickedCustomUnit: AppDef.update("PickedCustomUnit", ($, { unit }) =>
    $.evolve({
      picker: editingCustom((custom) => ({ ...custom, unit, unitLookup: null })),
      pickerError: null,
    }),
  ),
  SubmittedCustomSize: submittedCustomSize,
};

const editingPack =
  (change: (pack: PackDraft) => PackDraft) =>
  (picker: AppModel["picker"]): AppModel["picker"] =>
    picker === null || picker.pack === undefined || picker.pack === null
      ? picker
      : { ...picker, pack: change(picker.pack) };

const packError = () => ({
  count: t(
    "Počet balení musí být kladné celé číslo.",
    "Кількість упаковок має бути додатним цілим числом.",
  ),
  size: t(
    "Zadejte obsah jednoho balení a jednotku, nebo velikost přeskočte.",
    "Введіть вміст однієї упаковки й одиницю або пропустіть розмір.",
  ),
});

const cupError = () => ({
  count: t(
    "Počet kelímků musí být kladné celé číslo.",
    "Кількість стаканчиків має бути додатним цілим числом.",
  ),
  size: t(
    "Zadejte obsah jednoho kelímku a jednotku, nebo velikost přeskočte.",
    "Введіть вміст одного стаканчика й одиницю або пропустіть розмір.",
  ),
});

const contentsError = (picker: AppModel["picker"]) =>
  picker !== null && isCupUnit(picker.unit) ? cupError() : packError();

/** A positive count of packs, or null. */
const packCount = (pack: PackDraft) => {
  const count = parseAmount(pack.count);
  if (count === "invalid" || count === null || count === 0) return null;
  return Number.isInteger(count) ? count : null;
};

/** Records `count` packs, with one pack's contents when known, or explains what is missing. */
const packOutcome = (model: AppModel, pack: PackSize | null) => {
  const picker = model.picker;
  const draft = picker?.pack ?? null;
  const count = draft === null ? null : packCount(draft);
  if (picker === null || count === null)
    return { picker, pickerError: contentsError(picker).count, commands: [] };
  const action: Action = {
    _tag: "Buy",
    item: picker.item,
    unit: picker.unit,
    amount: count,
    label: null,
  };
  const buy = pack === null ? action : { ...action, pack };
  return { picker: null, pickerError: null, commands: [perform(buy)] };
};

/** A new size needs positive contents in a named unit other than the container's own. */
const typedPackSize = (model: AppModel): PackSize | null => {
  const picker = model.picker;
  const pack = picker?.pack ?? null;
  if (picker === null || pack === null) return null;
  const size = parseAmount(pack.size);
  const unit = Str.trim(resolvedUnit(model.client.operations, Str.trim(pack.unit)));
  if (!permitsContents(picker.unit)(unit) || unit.length > 256 || unitKey(unit) === "") return null;
  if (size === "invalid" || size === null || size === 0) return null;
  return { amount: size, unit };
};

const submittedPackOutcome = (model: AppModel) => {
  const size = typedPackSize(model);
  return size === null
    ? { picker: model.picker, pickerError: contentsError(model.picker).size, commands: [] }
    : packOutcome(model, size);
};

const typedPackField = (
  model: AppModel,
  input: { readonly field: "count" | "size" | "unit"; readonly value: string },
) =>
  editingPack((pack) =>
    input.field === "unit"
      ? {
          ...pack,
          unit: resolvedUnit(model.client.operations, input.value),
          unitLookup: { active: -1, typed: input.value },
        }
      : { ...pack, [input.field]: input.value, unitLookup: null },
  );

const updatedPack = AppDef.update("UpdatedPack", ($, input) =>
  $.evolve({ picker: typedPackField($.model, input), pickerError: null }),
);

const openedPackUnitLookup = AppDef.update("OpenedPackUnitLookup", ($, { active }) =>
  $.evolve({
    picker: editingPack((pack) => ({ ...pack, unitLookup: reopened(pack.unitLookup, active) })),
  }),
);

const pickedPackUnit = AppDef.update("PickedPackUnit", ($, { unit }) =>
  $.evolve({
    picker: editingPack((pack) => ({ ...pack, unit, unitLookup: null })),
    pickerError: null,
  }),
);

const pickedPackSize = AppDef.update("PickedPackSize", ($, { amount, unit }) => {
  const { commands, ...next } = packOutcome($.model, { amount, unit });
  return $.evolve(next).run(...commands);
});

const submittedPackSize = AppDef.update("SubmittedPackSize", ($) => {
  const { commands, ...next } = submittedPackOutcome($.model);
  return $.evolve(next).run(...commands);
});

const skippedPackSize = AppDef.update("SkippedPackSize", ($) => {
  const { commands, ...next } = packOutcome($.model, null);
  return $.evolve(next).run(...commands);
});

const packUpdates = {
  UpdatedPack: updatedPack,
  OpenedPackUnitLookup: openedPackUnitLookup,
  ClosedPackUnitLookup: AppDef.update("ClosedPackUnitLookup", ($) =>
    $.evolve({ picker: editingPack((pack) => ({ ...pack, unitLookup: null })) }),
  ),
  PickedPackUnit: pickedPackUnit,
  PickedPackSize: pickedPackSize,
  SubmittedPackSize: submittedPackSize,
  SkippedPackSize: skippedPackSize,
};

export const listUpdates = {
  ...draftUpdates,
  OpenedRow: openedRow,
  ...rowUpdates,
  ClickedMoveRow: clickedMoveRow,
  TappedCheckbox: tappedCheckbox,
  HeldCheckbox: AppDef.update("HeldCheckbox", ($, { item, unit }) => {
    const shop = projection($.model.client.operations);
    const row = findRow({ rows: shop.rows, item, unit });
    return row === null ? $.model : $.evolve({ picker: pickerFor(shop, row), pickerError: null });
  }),
  PickedSize: pickedSize,
  ClickedOlderSizes: AppDef.update("ClickedOlderSizes", ($) =>
    $.evolve({ picker: (picker) => (picker === null ? null : { ...picker, older: true }) }),
  ),
  ...customUpdates,
  ...packUpdates,
  ClosedPicker: AppDef.update("ClosedPicker", ($) => $.evolve({ picker: null, pickerError: null })),
  ClickedUndo: AppDef.update("ClickedUndo", ($, { purchase }) =>
    $.run(record({ kind: "undo", purchase })),
  ),
  ClickedJoin: AppDef.update("ClickedJoin", ($) => $.run(record({ kind: "join" }))),
  ClickedFinish: AppDef.update("ClickedFinish", ($) => $.evolve({ finishing: "review" })),
  ClickedFinishEveryone: AppDef.update("ClickedFinishEveryone", ($) =>
    $.evolve({ finishing: "everyone" }),
  ),
  ConfirmedFinish: AppDef.update("ConfirmedFinish", ($, { everyone }) =>
    $.evolve({ finishing: "closed" }).run(record({ kind: "finish", everyone })),
  ),
  ClosedFinish: AppDef.update("ClosedFinish", ($) => $.evolve({ finishing: "closed" })),
  ClickedResolve: AppDef.update("ClickedResolve", ($, { conflict, choice }) =>
    $.run(record({ kind: "resolve", conflict, choice })),
  ),
} as const;
