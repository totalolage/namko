import * as Arr from "effect/Array";
import { useState } from "react";
import { itemUnitGroups, shoppingUnitGroups } from "../../../../../packages/core/src/item-units";
import { unitDetail, unitLabel } from "../../../../../packages/core/src/unit-catalog";
import { unitOptionsOf } from "../../../../../packages/core/src/unit-lookup";
import { t } from "../../locale";
import { Field } from "../../ui/field";
import type { MenuOption } from "../../ui/select";
import type { List } from "../core";
import { amountValue } from "../format";
import { useHousehold } from "../session/hooks";
import {
  resolveUnit,
  sectionedCatalogUnitChoices,
  shoppingUnitChoices,
  typeUnit,
  type UnitChoice,
  type UnitTyping,
  unitFieldText,
} from "./units";

interface SuggestionInput {
  readonly list: List;
  readonly item: string | undefined;
  readonly extraUnits: readonly string[] | undefined;
  /** Shopping fields start from a shortlist; `more` is whether the rest was asked for. */
  readonly shortlist: { readonly more: boolean; readonly showMore: () => void } | undefined;
}

function unitChoicesFor(input: SuggestionInput, query: string): readonly UnitChoice[] {
  const { list, shortlist } = input;
  const source = { source: list, item: input.item, extraUnits: input.extraUnits };
  if (shortlist === undefined)
    return sectionedCatalogUnitChoices({ units: list.units, groups: itemUnitGroups(source) })(
      query,
    );
  return shoppingUnitChoices({
    units: list.units,
    groups: shoppingUnitGroups(source),
    more: shortlist.more,
  })(query);
}

/** Household units matching a search (ingredient units first), then the typed term to add. */
const unitSuggestions =
  (input: SuggestionInput) =>
  (query: string, choose: (unit: string) => void): readonly MenuOption[] =>
    Arr.map(unitChoicesFor(input, query), (choice) => {
      const plain = !choice.add && choice.more !== true;
      return {
        key: choice.key,
        title: choice.title,
        add: !plain,
        keepOpen: choice.more === true,
        section: choice.section,
        detail: plain ? unitDetail(input.list.units, choice.unit) : "",
        onPress:
          choice.more === true ? () => input.shortlist?.showMore() : () => choose(choice.unit),
      };
    });

/**
 * The field's search: the text typed since focus or the last choice, and whether a shopping field
 * was asked for more than its shortlist. Focus starts both over.
 */
function useUnitSearch(shortlisted: boolean | undefined) {
  const [typing, setTyping] = useState<UnitTyping | undefined>(undefined);
  const [focused, setFocused] = useState(false);
  const [more, setMore] = useState(false);
  const clear = () => setTyping(undefined);
  return {
    typing,
    focused,
    query: typing?.text ?? "",
    shortlist: shortlisted === true ? { more, showMore: () => setMore(true) } : undefined,
    type: setTyping,
    clear,
    blur: () => {
      clear();
      setFocused(false);
    },
    focus: () => {
      setFocused(true);
      clear();
      setMore(false);
    },
  };
}

/**
 * A searchable unit dropdown. It shows the unit's form for the amount until text is typed,
 * then that text until a choice or blur. Unknown terms stay available to save with the form.
 */
export function UnitField(props: {
  readonly label?: string;
  readonly item?: string | undefined;
  readonly extraUnits?: readonly string[] | undefined;
  readonly unit: string;
  readonly amount: string;
  readonly placeholder?: string;
  /** Shopping rows offer a contextual shortlist first; search and "more" still reach every unit. */
  readonly shortlist?: boolean;
  /** Typing marks the edit "blur": a partial term waits for the field to finish. */
  readonly onChange: (unit: string, timing?: "blur") => void;
  readonly onBlur?: (() => void) | undefined;
  readonly onSubmit?: (() => void) | undefined;
}) {
  const { list } = useHousehold();
  const search = useUnitSearch(props.shortlist);
  const options = unitOptionsOf(list.units);
  const amount = amountValue(props.amount);
  const text = unitFieldText({
    typing: search.typing,
    unit: props.unit,
    label: (unit) =>
      search.focused === true && amount === null
        ? unit
        : unitLabel(list.units, resolveUnit(options)(unit), amount),
  });
  const source = { list, item: props.item, extraUnits: props.extraUnits };
  return (
    <Field
      dropdown
      keyboard="unit"
      label={props.label ?? t("Jednotka", "Одиниця")}
      onBlur={() => {
        search.blur();
        props.onBlur?.();
      }}
      onChangeText={(typed) => {
        const next = typeUnit({
          typing: search.typing,
          unit: props.unit,
          shown: text,
          text: typed,
        });
        search.type(next.typing);
        props.onChange(next.unit, "blur");
      }}
      onFocus={search.focus}
      onSubmit={props.onSubmit}
      placeholder={props.placeholder ?? t("Volitelná", "Необов’язково")}
      suggestions={() =>
        unitSuggestions({ ...source, shortlist: search.shortlist })(search.query, (unit) => {
          search.clear();
          props.onChange(unit);
        })
      }
      value={text}
    />
  );
}
