import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { itemTranslationAliases } from "../../../../packages/core/src/enrichment";
import { sameName } from "../../../../packages/core/src/ingredient-lookup";
import { unitKey } from "../../../../packages/core/src/unit-lookup";
import type { Intent } from "../household";
import { t } from "../locale";
import {
  amountInput,
  itemNamed,
  moveIndex,
  parseAmount,
  projection,
  type Row,
  tap,
} from "../present";
import { canonicalUnitNamed } from "../units";
import { EditDelay, stopEditing } from "./autosave";
import { AppDef } from "./def";
import type { Action, ItemDraft } from "./messages";
import { type AppModel, emptyDraft } from "./model";
import { Perform } from "./perform";
import { invalidAmount, withItemPhoto } from "./recipe-changes";
import { busyFor, isDraft, isRow, releasing, settling, waitForPhoto } from "./update-photo";

export const perform = (action: Action) => Perform.make({ action });
export const record = (intent: Intent) => perform({ _tag: "Record", intent });

/** Frees the new item's local preview. */
export const releasingDraft = (draft: ItemDraft) => releasing(draft.preview);

/** Closes the open row: its photo task stops and its preview is freed. */
export const closingRow = (model: AppModel) => {
  const { picture, commands } = settling({ model, owns: isRow });
  return { row: null, picture, commands: [...commands, ...releasing(model.row?.preview ?? "")] };
};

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

const submittedDraft = AppDef.update("SubmittedDraft", ($) => {
  const { draft, client } = $.model;
  const name = Str.trim(draft.name);
  if (name === "")
    return $.evolve({ draftError: t("Zadejte název položky.", "Введіть назву товару.") });
  const amount = parseAmount(draft.amount);
  if (amount === "invalid") return $.evolve({ draftError: invalidAmount() });
  if (busyFor(isDraft)($.model.picture)) return $.evolve({ draftError: waitForPhoto() });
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
    ...releasingDraft(draft),
    perform({
      _tag: "AddItem",
      item,
      name,
      unit,
      amount,
      ...withItemPhoto(draft.photo),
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
          photo: "",
          preview: "",
        },
      });
});

export const rowEdit = (model: AppModel) => {
  const row = model.row;
  if (
    row === null ||
    findRow({ rows: projection(model.client.operations).rows, item: row.item, unit: row.unit }) ===
      null
  )
    return { row: null, commands: [] };
  const amount = parseAmount(row.amount);
  if (amount === "invalid") return { row: { ...row, error: invalidAmount() }, commands: [] };
  if (amount === parseAmount(row.initial)) return { row, commands: [] };
  return {
    row: { ...row, initial: row.amount, error: null },
    commands: [
      Perform.make({
        action: { _tag: "Record", intent: { kind: "set", item: row.item, unit: row.unit, amount } },
        origin: { membership: model.client.membership, previous: row },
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

const pickerFor = (row: Row) => {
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
  const row = findRow({ rows: projection($.model.client.operations).rows, item, unit });
  if (row === null || row.done) return $.model;
  const choice = tap(row);
  if (choice.kind === "picker") return $.evolve({ picker: pickerFor(row), pickerError: null });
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

type DraftName = Pick<ItemDraft, "item" | "name">;

/** A staged photo follows spelling corrections. A saved preview belongs to its catalog item. */
const keepsPhoto = (model: AppModel, named: DraftName) => {
  const { draft } = model;
  if (!sameName({ before: draft.name, after: named.name })) return false;
  if (draft.photo !== "") return true;
  const catalog = projection(model.client.operations).catalog;
  const aliases = itemTranslationAliases({ manifest: model.enrichment, catalog });
  const owner = (entry: DraftName) =>
    entry.item ?? itemNamed({ catalog, name: entry.name, aliases });
  return owner(draft) === owner(named);
};

const renamingDraft = (model: AppModel, named: DraftName) => {
  const { draft } = model;
  if (keepsPhoto(model, named))
    return { draft: { ...draft, ...named }, picture: model.picture, commands: [] };
  const { picture, commands } = settling({ model, owns: isDraft });
  return {
    draft: { ...draft, ...named, photo: "", preview: "" },
    picture,
    commands: [...commands, ...releasingDraft(draft)],
  };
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
    const closing = closingRow($.model);
    return $.evolve({ row: null, picture: closing.picture }).run(
      ...closing.commands,
      stopEditing(),
      record({ kind: "remove", item: row.item, unit: row.unit }),
    );
  }),
  ClosedRow: AppDef.update("ClosedRow", ($) => {
    const closing = closingRow($.model);
    const edit = rowEdit($.model);
    return $.evolve({
      row: null,
      picture: closing.picture,
      notice: edit.row?.error ?? $.model.notice,
    }).run(stopEditing(), ...closing.commands, ...edit.commands);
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
  const next = renamingDraft($.model, { item: null, name: value });
  return $.evolve({
    draft: { ...next.draft, active: -1, unitLookup: null },
    picture: next.picture,
    draftError: null,
  }).run(...next.commands);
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
        unitLookup: { active, typed: $.model.draft.unitLookup?.typed ?? null },
      },
    }),
  ),
  ClosedDraftUnitLookup: AppDef.update("ClosedDraftUnitLookup", ($) =>
    $.evolve({ draft: { ...$.model.draft, unitLookup: null } }),
  ),
  PickedDraftUnit: AppDef.update("PickedDraftUnit", ($, { unit }) =>
    $.evolve({ draft: { ...$.model.draft, unit, unitLookup: null }, draftError: null }),
  ),
  PickedSuggestion: AppDef.update("PickedSuggestion", ($, named) => {
    const next = renamingDraft($.model, named);
    return $.evolve({ draft: { ...next.draft, active: null }, picture: next.picture }).run(
      ...next.commands,
    );
  }),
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

export const listUpdates = {
  ...draftUpdates,
  OpenedRow: openedRow,
  ...rowUpdates,
  ClickedMoveRow: clickedMoveRow,
  TappedCheckbox: tappedCheckbox,
  HeldCheckbox: AppDef.update("HeldCheckbox", ($, { item, unit }) => {
    const row = findRow({ rows: projection($.model.client.operations).rows, item, unit });
    return row === null ? $.model : $.evolve({ picker: pickerFor(row), pickerError: null });
  }),
  PickedSize: pickedSize,
  ClickedOlderSizes: AppDef.update("ClickedOlderSizes", ($) =>
    $.evolve({ picker: (picker) => (picker === null ? null : { ...picker, older: true }) }),
  ),
  ...customUpdates,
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
