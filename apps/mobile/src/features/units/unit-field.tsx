import * as Arr from "effect/Array";
import { useState } from "react";
import { unitDetail, unitLabel, unitNames } from "../../../../../packages/core/src/unit-catalog";
import { t } from "../../locale";
import { Field } from "../../ui/field";
import type { MenuOption } from "../../ui/select";
import type { List } from "../core";
import { amountValue } from "../format";
import { useHousehold } from "../session/hooks";
import { resolveUnit, unitChoices, unitFieldText } from "./units";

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
 * otherwise. Unknown terms stay available to save with the form.
 */
export function UnitField(props: {
  readonly label?: string;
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
  const names = unitNames(list.units);
  const text = unitFieldText({
    editing,
    unit: props.unit,
    label: (unit) => unitLabel(list.units, resolveUnit(names)(unit), amountValue(props.amount)),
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
        unitSuggestions(list.units)(query, (unit) => {
          setQuery("");
          props.onChange(unit);
        })
      }
      value={text}
    />
  );
}
