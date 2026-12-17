import * as Arr from "effect/Array";
import { useState } from "react";
import { unitDetail, unitLabel, unitNames } from "../../../../../packages/core/src/unit-catalog";
import { t } from "../../locale";
import { Field } from "../../ui/field";
import type { MenuOption } from "../../ui/select";
import type { List } from "../core";
import { amountValue } from "../format";
import { useHousehold } from "../session/hooks";
import { unitChoices, unitFieldText } from "../units/units";

/** Household units matching a search, then the typed term to add. */
const unitSuggestions =
  (units: List["units"]) =>
  (query: string, choose: (unit: string) => void): readonly MenuOption[] =>
    Arr.map(unitChoices(unitNames(units))(query), (choice) => ({
      key: choice.key,
      title: choice.title,
      add: choice.add,
      detail: unitDetail(units, choice.unit),
      onPress: () => choose(choice.unit),
    }));

/**
 * A searchable unit dropdown. It shows the raw term while focused and its form for the amount
 * otherwise. New terms save with the recipe.
 */
export function UnitField(props: {
  readonly label?: string;
  readonly border?: boolean;
  readonly unit: string;
  readonly amount: string;
  readonly placeholder?: string;
  readonly onChange: (unit: string) => void;
}) {
  const { list } = useHousehold();
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(false);
  const text = unitFieldText({
    editing,
    unit: props.unit,
    label: (unit) => unitLabel(list.units, unit, amountValue(props.amount)),
  });
  return (
    <Field
      dropdown
      keyboard="unit"
      labelPosition={props.border === true ? "border" : "above"}
      label={props.label ?? t("Jednotka", "Одиниця")}
      onBlur={() => setEditing(false)}
      onChangeText={(unit) => {
        setQuery(unit);
        props.onChange(unit);
      }}
      onFocus={() => {
        setQuery("");
        setEditing(true);
      }}
      placeholder={props.placeholder ?? t("Volitelná", "Необов’язково")}
      suggestions={() => unitSuggestions(list.units)(query, props.onChange)}
      value={text}
    />
  );
}
