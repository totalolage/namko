import { t } from "../../locale";
import { Field } from "../../ui/field";
import { Pair } from "../../ui/layout";
import { UnitField } from "../units/unit-field";
import type { ItemDraft } from "./draft";

/** The optional amount and unit of a list row (L2, L3). */
export function AmountFields(props: {
  readonly item: string | undefined;
  readonly draft: ItemDraft;
  readonly onChange: (draft: ItemDraft, timing?: "blur") => void;
  readonly onFinish?: (() => void) | undefined;
  readonly unitHint: string;
}) {
  const { draft, onChange } = props;
  return (
    <Pair>
      <Field
        onBlur={props.onFinish}
        onSubmit={props.onFinish}
        keyboard="decimal"
        label={t("Množství", "Кількість")}
        onChangeText={(amount) => onChange({ ...draft, amount })}
        placeholder={t("Volitelné", "Необов’язково")}
        value={draft.amount}
      />
      <UnitField
        amount={draft.amount}
        item={props.item}
        shortlist
        onBlur={props.onFinish}
        onChange={(unit, timing) => onChange({ ...draft, unit }, timing)}
        onSubmit={props.onFinish}
        placeholder={props.unitHint}
        unit={draft.unit}
      />
    </Pair>
  );
}
