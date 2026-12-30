import * as Str from "effect/String";
import { unitKey } from "../../../../packages/core/src/unit-lookup";
import { t } from "../locale";
import { shopOf } from "../present";
import { canonicalUnitNamed, judgeLink, unitName, unitNamed } from "../units";
import { AppDef } from "./def";
import type { HouseholdView, LinkDraft, UnitsDraft } from "./messages";
import { record } from "./update-list";

const blankUnits: UnitsDraft = { query: "", adding: null, error: null, saved: null, linking: null };

export const unitsView = (draft: UnitsDraft = blankUnits): HouseholdView => ({
  _tag: "units",
  draft,
});

/** Applies a change to the open household units; while closed there is nothing to change. */
const editing =
  (change: (units: UnitsDraft) => UnitsDraft) =>
  (view: HouseholdView): HouseholdView =>
    view._tag === "units" ? unitsView(change(view.draft)) : view;

const submittedNewUnit = AppDef.update("SubmittedNewUnit", ($) => {
  const view = $.model.householdView;
  if (view._tag !== "units") return $.model;
  const unit = Str.trim(view.draft.adding ?? "");
  const catalog = shopOf($.model).units;
  const known = canonicalUnitNamed(catalog)(unit) ?? unitNamed(catalog)(unit);
  const name = unitName(catalog);
  const refuse = (error: string) =>
    $.evolve({ householdView: editing((units) => ({ ...units, error })) });
  if (unitKey(unit) === "") return refuse(t("Zadejte název jednotky.", "Введіть назву одиниці."));
  if (known !== null)
    return refuse(t(`Jednotka ${name(known)} už existuje.`, `Одиниця ${name(known)} вже існує.`));
  const saved = t(`Přidáno: ${unit}`, `Додано: ${unit}`);
  return $.evolve({ householdView: unitsView({ ...blankUnits, saved }) }).run(
    record({ kind: "unit", unit }),
  );
});

const updatedLink = AppDef.update("UpdatedLink", ($, { field, value }) =>
  $.evolve({
    householdView: editing((units) =>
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
  const view = $.model.householdView;
  const linking = view._tag === "units" ? view.draft.linking : null;
  if (linking === null) return $.model;
  const shop = shopOf($.model);
  const state = judgeLink(shop)(linking.draft);
  if (state.kind !== "ready") return $.model;
  const name = unitName(shop.units);
  const pair = `${name(state.link.from)} = ${name(state.link.to)}`;
  const saved = t(`Propojeno: ${pair}`, `Пов’язано: ${pair}`);
  return $.evolve({ householdView: unitsView({ ...blankUnits, saved }) }).run(
    record({ kind: "link", ...state.link }),
  );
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
  UpdatedUnitSearch: AppDef.update("UpdatedUnitSearch", ($, { query }) =>
    $.evolve({ householdView: editing((units) => ({ ...units, query, saved: null })) }),
  ),
  ClickedAddUnit: AppDef.update("ClickedAddUnit", ($, { name }) =>
    $.evolve({ householdView: editing((units) => ({ ...units, adding: name, error: null })) }),
  ),
  UpdatedNewUnit: AppDef.update("UpdatedNewUnit", ($, { name }) =>
    $.evolve({ householdView: editing((units) => ({ ...units, adding: name, error: null })) }),
  ),
  SubmittedNewUnit: submittedNewUnit,
  ClosedNewUnit: AppDef.update("ClosedNewUnit", ($) =>
    $.evolve({ householdView: editing((units) => ({ ...units, adding: null, error: null })) }),
  ),
  OpenedLink: AppDef.update("OpenedLink", ($, { draft, suggested }) =>
    $.evolve({
      householdView: editing((units) => ({
        ...units,
        saved: null,
        linking: { draft, initial: draft, suggested },
      })),
    }),
  ),
  UpdatedLink: updatedLink,
  ClickedResetLink: AppDef.update("ClickedResetLink", ($) =>
    $.evolve({
      householdView: editing((units) =>
        units.linking === null
          ? units
          : { ...units, linking: { ...units.linking, draft: units.linking.initial } },
      ),
    }),
  ),
  SubmittedLink: submittedLink,
  ClosedLink: AppDef.update("ClosedLink", ($) =>
    $.evolve({ householdView: editing((units) => ({ ...units, linking: null })) }),
  ),
} as const;
