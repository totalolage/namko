import * as Arr from "effect/Array";
import { useState } from "react";
import { itemUnitGroups } from "../../../../../packages/core/src/item-units";
import { unitDetail, unitLabel } from "../../../../../packages/core/src/unit-catalog";
import { unitOptionsOf } from "../../../../../packages/core/src/unit-lookup";
import { t } from "../../locale";
import { Field } from "../../ui/field";
import type { MenuOption } from "../../ui/select";
import type { List } from "../core";
import { amountValue } from "../format";
import { useHousehold } from "../session/hooks";
import { resolveUnit, sectionedCatalogUnitChoices, unitFieldText } from "./units";

/** Household units matching a search (ingredient units first), then the typed term to add. */
const unitSuggestions =
  (input: {
    readonly list: List;
    readonly item: string | undefined;
    readonly extraUnits: readonly string[] | undefined;
  }) =>
  (query: string, choose: (unit: string) => void): readonly MenuOption[] => {
    const groups = itemUnitGroups({
      source: input.list,
      item: input.item,
      extraUnits: input.extraUnits,
    });
    return Arr.map(
      sectionedCatalogUnitChoices({ units: input.list.units, groups })(query),
      (choice) => ({
        key: choice.key,
        title: choice.title,
        add: choice.add,
        section: choice.section,
        detail: choice.add ? "" : unitDetail(input.list.units, choice.unit),
        onPress: () => choose(choice.unit),
      }),
    );
  };

/**
 * A searchable unit dropdown. It shows the raw term while focused and its form for the amount
 * otherwise. Unknown terms stay available to save with the form.
 */
export function UnitField(props: {
  readonly label?: string;
  readonly item?: string | undefined;
  readonly extraUnits?: readonly string[] | undefined;
  readonly unit: string;
  readonly amount: string;
  readonly placeholder?: string;
  /** Typing marks the edit "blur": a partial term waits for the field to finish. */
  readonly onChange: (unit: string, timing?: "blur") => void;
  readonly onBlur?: (() => void) | undefined;
  readonly onSubmit?: (() => void) | undefined;
}) {
  const { list } = useHousehold();
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(false);
  const options = unitOptionsOf(list.units);
  const text = unitFieldText({
    editing,
    unit: props.unit,
    label: (unit) => unitLabel(list.units, resolveUnit(options)(unit), amountValue(props.amount)),
  });
  return (
    <Field
      dropdown
      keyboard="unit"
      label={props.label ?? t("Jednotka", "Одиниця")}
      onBlur={() => {
        setEditing(false);
        props.onBlur?.();
      }}
      onChangeText={(unit) => {
        setQuery(unit);
        props.onChange(unit, "blur");
      }}
      onFocus={() => {
        setQuery("");
        setEditing(true);
      }}
      onSubmit={props.onSubmit}
      placeholder={props.placeholder ?? t("Volitelná", "Необов’язково")}
      suggestions={() =>
        unitSuggestions({ list, item: props.item, extraUnits: props.extraUnits })(query, (unit) => {
          setQuery("");
          props.onChange(unit);
        })
      }
      value={text}
    />
  );
}
