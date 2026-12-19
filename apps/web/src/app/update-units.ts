import * as Str from "effect/String";
import { unitKey } from "../../../../packages/core/src/unit-lookup";
import { t } from "../locale";
import { projection } from "../present";
import { canonicalUnitNamed, judgeLink, unitName, unitNamed } from "../units";
import { AppDef } from "./def";
import type { LinkDraft, UnitsDraft } from "./messages";
import { record } from "./update-list";

const blankUnits: UnitsDraft = { query: "", adding: null, error: null, saved: null, linking: null };

/** Applies a change to the open household units; while closed there is nothing to change. */
const editing =
  (change: (units: UnitsDraft) => UnitsDraft) =>
  (units: UnitsDraft | null): UnitsDraft | null =>
    units === null ? null : change(units);

const submittedNewUnit = AppDef.update("SubmittedNewUnit", ($) => {
  const unit = Str.trim($.model.units?.adding ?? "");
  const catalog = projection($.model.client.operations).units;
  const known = canonicalUnitNamed(catalog)(unit) ?? unitNamed(catalog)(unit);
  const name = unitName(catalog);
  const refuse = (error: string) => $.evolve({ units: editing((units) => ({ ...units, error })) });
  if (unitKey(unit) === "") return refuse(t("Zadejte název jednotky.", "Введіть назву одиниці."));
  if (known !== null)
    return refuse(t(`Jednotka ${name(known)} už existuje.`, `Одиниця ${name(known)} вже існує.`));
  const saved = t(`Přidáno: ${unit}`, `Додано: ${unit}`);
  return $.evolve({ units: { ...blankUnits, saved } }).run(record({ kind: "unit", unit }));
});

const updatedLink = AppDef.update("UpdatedLink", ($, { field, value }) =>
  $.evolve({
    units: editing((units) =>
      units.linking === null
        ? units
        : {
            ...units,
            linking: { ...units.linking, draft: { ...units.linking.draft, [field]: value } },
          },
    ),
  }),
);

const submittedLink = AppDef.update("SubmittedLink", ($) => {
  const linking = $.model.units?.linking ?? null;
  if (linking === null) return $.model;
  const shop = projection($.model.client.operations);
  const state = judgeLink(shop)(linking.draft);
  if (state.kind !== "ready") return $.model;
  const name = unitName(shop.units);
  const pair = `${name(state.link.from)} = ${name(state.link.to)}`;
  const saved = t(`Propojeno: ${pair}`, `Пов’язано: ${pair}`);
  return $.evolve({ units: { ...blankUnits, saved } }).run(record({ kind: "link", ...state.link }));
});

/** Whether the typed link differs from what the form opened with. */
export const linkChanged = (linking: {
  readonly draft: LinkDraft;
  readonly initial: LinkDraft;
}) => {
  const { draft, initial } = linking;
  return (
    draft.from !== initial.from ||
    draft.to !== initial.to ||
    draft.fromAmount !== initial.fromAmount ||
    draft.toAmount !== initial.toAmount ||
    draft.item !== initial.item
  );
};

export const unitUpdates = {
  OpenedUnits: AppDef.update("OpenedUnits", ($) => $.evolve({ units: blankUnits })),
  ClosedUnits: AppDef.update("ClosedUnits", ($) => $.evolve({ units: null })),
  UpdatedUnitSearch: AppDef.update("UpdatedUnitSearch", ($, { query }) =>
    $.evolve({ units: editing((units) => ({ ...units, query, saved: null })) }),
  ),
  ClickedAddUnit: AppDef.update("ClickedAddUnit", ($, { name }) =>
    $.evolve({ units: editing((units) => ({ ...units, adding: name, error: null })) }),
  ),
  UpdatedNewUnit: AppDef.update("UpdatedNewUnit", ($, { name }) =>
    $.evolve({ units: editing((units) => ({ ...units, adding: name, error: null })) }),
  ),
  SubmittedNewUnit: submittedNewUnit,
  ClosedNewUnit: AppDef.update("ClosedNewUnit", ($) =>
    $.evolve({ units: editing((units) => ({ ...units, adding: null, error: null })) }),
  ),
  OpenedLink: AppDef.update("OpenedLink", ($, { draft, suggested }) =>
    $.evolve({
      units: editing((units) => ({
        ...units,
        saved: null,
        linking: { draft, initial: draft, suggested },
      })),
    }),
  ),
  UpdatedLink: updatedLink,
  ClickedResetLink: AppDef.update("ClickedResetLink", ($) =>
    $.evolve({
      units: editing((units) =>
        units.linking === null
          ? units
          : { ...units, linking: { ...units.linking, draft: units.linking.initial } },
      ),
    }),
  ),
  SubmittedLink: submittedLink,
  ClosedLink: AppDef.update("ClosedLink", ($) =>
    $.evolve({ units: editing((units) => ({ ...units, linking: null })) }),
  ),
} as const;
