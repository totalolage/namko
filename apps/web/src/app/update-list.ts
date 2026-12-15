import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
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
import { AppDef } from "./def";
import type { Action } from "./messages";
import { emptyDraft } from "./model";
import { Perform } from "./perform";

export const perform = (action: Action) => Perform.make({ action });
export const record = (intent: Intent) => perform({ _tag: "Record", intent });

export const invalidAmount = () =>
  t("Množství musí být nezáporné číslo.", "Кількість має бути невід’ємним числом.");

const findRow = (input: {
  readonly rows: readonly Row[];
  readonly item: string;
  readonly unit: string;
}) =>
  Option.getOrNull(
    Arr.findFirst(input.rows, (row) => row.item === input.item && row.unit === input.unit),
  );

const submittedDraft = AppDef.update("SubmittedDraft", ($) => {
  const { draft, client } = $.model;
  const name = Str.trim(draft.name);
  if (name === "")
    return $.evolve({ draftError: t("Zadejte název položky.", "Введіть назву товару.") });
  const amount = parseAmount(draft.amount);
  if (amount === "invalid") return $.evolve({ draftError: invalidAmount() });
  const item = draft.item ?? itemNamed({ catalog: projection(client.operations).catalog, name });
  return $.evolve({ draft: emptyDraft, draftError: null }).run(
    perform({
      _tag: "AddItem",
      item,
      name,
      unit: amount === null ? "" : Str.trim(draft.unit),
      amount,
    }),
  );
});

const openedRow = AppDef.update("OpenedRow", ($, { item, unit }) => {
  const row = findRow({ rows: projection($.model.client.operations).rows, item, unit });
  return row === null
    ? $.model
    : $.evolve({ row: { item, unit, amount: amountInput(row.amount) } });
});

const submittedRowAmount = AppDef.update("SubmittedRowAmount", ($) => {
  const row = $.model.row;
  if (row === null) return $.model;
  const amount = parseAmount(row.amount);
  if (amount === "invalid") return $.evolve({ notice: invalidAmount() });
  return $.evolve({ row: null }).run(
    record({ kind: "set", item: row.item, unit: row.unit, amount }),
  );
});

const clickedMoveRow = AppDef.update("ClickedMoveRow", ($, { step }) => {
  const row = $.model.row;
  if (row === null) return $.model;
  const index = moveIndex({ rows: projection($.model.client.operations).rows, row, step });
  return index === null ? $.model : $.run(record({ kind: "move", item: row.item, index }));
});

const tappedCheckbox = AppDef.update("TappedCheckbox", ($, { item, unit }) => {
  const row = findRow({ rows: projection($.model.client.operations).rows, item, unit });
  if (row === null || row.done) return $.model;
  const choice = tap(row);
  if (choice.kind === "picker")
    return $.evolve({ picker: { item, unit, custom: null, older: false }, pickerError: null });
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

const submittedCustomSize = AppDef.update("SubmittedCustomSize", ($) => {
  const picker = $.model.picker;
  const custom = picker?.custom ?? null;
  if (picker === null || custom === null) return $.model;
  const count = parseAmount(custom.count);
  const size = parseAmount(custom.size);
  if (count === "invalid" || size === "invalid" || count === 0)
    return $.evolve({
      pickerError: t(
        "Počet a obsah balení musí být kladná čísla.",
        "Кількість упаковок і вміст мають бути додатними числами.",
      ),
    });
  const packs = count ?? 1;
  const unit = size === null ? "" : Str.trim(custom.unit);
  const amount = size === null ? null : Number((packs * size).toFixed(6));
  const named = Str.trim(custom.label);
  const label =
    named !== ""
      ? named
      : packs > 1 && size !== null
        ? `${packs} × ${amountInput(size)} ${unit}`
        : null;
  return $.evolve({ picker: null, pickerError: null }).run(
    perform({ _tag: "Buy", item: picker.item, unit, amount, label }),
  );
});

export const listUpdates = {
  UpdatedDraft: AppDef.update("UpdatedDraft", ($, { field, value }) =>
    $.evolve({
      draft: (draft) => ({ ...draft, [field]: value, item: field === "name" ? null : draft.item }),
      draftError: null,
    }),
  ),
  PickedSuggestion: AppDef.update("PickedSuggestion", ($, { item, name }) =>
    $.evolve({ draft: (draft) => ({ ...draft, item, name }) }),
  ),
  SubmittedDraft: submittedDraft,
  OpenedRow: openedRow,
  UpdatedRowAmount: AppDef.update("UpdatedRowAmount", ($, { amount }) =>
    $.evolve({ row: (row) => (row === null ? null : { ...row, amount }) }),
  ),
  SubmittedRowAmount: submittedRowAmount,
  ClickedRemoveRow: AppDef.update("ClickedRemoveRow", ($) =>
    $.model.row === null
      ? $.model
      : $.evolve({ row: null }).run(
          record({ kind: "remove", item: $.model.row.item, unit: $.model.row.unit }),
        ),
  ),
  ClickedMoveRow: clickedMoveRow,
  ClosedRow: AppDef.update("ClosedRow", ($) => $.evolve({ row: null })),
  TappedCheckbox: tappedCheckbox,
  HeldCheckbox: AppDef.update("HeldCheckbox", ($, { item, unit }) =>
    $.evolve({ picker: { item, unit, custom: null, older: false }, pickerError: null }),
  ),
  PickedSize: pickedSize,
  ClickedOlderSizes: AppDef.update("ClickedOlderSizes", ($) =>
    $.evolve({ picker: (picker) => (picker === null ? null : { ...picker, older: true }) }),
  ),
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
                label: custom.label,
              },
            },
    }),
  ),
  UpdatedCustomSize: AppDef.update("UpdatedCustomSize", ($, { field, value }) =>
    $.evolve({
      picker: (picker) =>
        picker === null || picker.custom === null
          ? picker
          : { ...picker, custom: { ...picker.custom, [field]: value } },
      pickerError: null,
    }),
  ),
  SubmittedCustomSize: submittedCustomSize,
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
