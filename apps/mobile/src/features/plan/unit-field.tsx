import * as Arr from "effect/Array";
import { useState } from "react";
import { unitDetail, unitLabel } from "../../../../../packages/core/src/unit-catalog";
import { t } from "../../locale";
import { Field } from "../../ui/field";
import type { MenuOption } from "../../ui/select";
import type { List } from "../core";
import { amountValue } from "../format";
import { useHousehold } from "../session/hooks";
import { catalogUnitChoices, unitFieldText } from "../units/units";

/** Household units matching a search, then the typed term to add. */
const unitSuggestions =
  (units: List["units"]) =>
  (query: string, choose: (unit: string) => void): readonly MenuOption[] =>
    Arr.map(catalogUnitChoices(units)(query), (choice) => ({
      key: choice.key,
      title: choice.title,
      add: choice.add,
      detail: choice.add ? "" : unitDetail(units, choice.unit),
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
  /** Typing marks the edit "blur": a partial term waits for the field to finish. */
  readonly onChange: (unit: string, timing?: "blur") => void;
  readonly onBlur?: (() => void) | undefined;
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
      placeholder={props.placeholder ?? t("Volitelná", "Необов’язково")}
      suggestions={() => unitSuggestions(list.units)(query, (unit) => props.onChange(unit))}
      value={text}
    />
  );
}
