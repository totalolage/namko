import { t } from "../../locale";
import { Field } from "../../ui/field";
import { Pair } from "../../ui/layout";
import type { ItemDraft } from "./draft";

/** The optional amount and unit of a list row (L2, L3). */
export function AmountFields(props: {
  readonly draft: ItemDraft;
  readonly onChange: (draft: ItemDraft) => void;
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
      <Field
        onBlur={props.onFinish}
        onSubmit={props.onFinish}
        keyboard="unit"
        label={t("Jednotka", "Одиниця")}
        onChangeText={(unit) => onChange({ ...draft, unit })}
        placeholder={props.unitHint}
        value={draft.unit}
      />
    </Pair>
  );
}
