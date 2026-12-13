import { Field } from "../../ui/field";
import { Pair } from "../../ui/layout";
import type { ItemDraft } from "./draft";

/** The optional amount and unit of a list row (L2, L3). */
export function AmountFields(props: {
  readonly draft: ItemDraft;
  readonly onChange: (draft: ItemDraft) => void;
  readonly unitHint: string;
}) {
  const { draft, onChange } = props;
  return (
    <Pair>
      <Field
        keyboard="decimal"
        label="Množství"
        onChangeText={(amount) => onChange({ ...draft, amount })}
        placeholder="Volitelné"
        value={draft.amount}
      />
      <Field
        label="Jednotka"
        onChangeText={(unit) => onChange({ ...draft, unit })}
        placeholder={props.unitHint}
        value={draft.unit}
      />
    </Pair>
  );
}
