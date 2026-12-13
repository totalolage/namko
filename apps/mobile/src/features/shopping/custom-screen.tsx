import * as Option from "effect/Option";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Button } from "../../ui/button";
import { Field } from "../../ui/field";
import { Page, Pair } from "../../ui/layout";
import { Note } from "../../ui/note";
import type { Row } from "../core";
import { formatQuantity } from "../format";
import { freshId } from "../ids";
import { param } from "../params";
import { useHousehold } from "../session/hooks";
import { useSubmit } from "../use-submit";
import { findRow } from "./list-view";
import { customPurchase, packageDraft, packageTotal } from "./purchase";

/** The older package a shopper chose to adjust, if any. */
function olderSize(params: {
  readonly amount?: string | undefined;
  readonly sizeUnit?: string | undefined;
  readonly label?: string | undefined;
}): Size {
  if (params.sizeUnit === undefined) return undefined;
  const amount = param(params.amount);
  const label = param(params.label);
  const size = { amount: amount === "" ? null : Number(amount), unit: param(params.sizeUnit) };
  return label === "" ? size : { ...size, label };
}

function total(draft: ReturnType<ReturnType<typeof packageDraft>>) {
  const result = packageTotal(draft);
  if (!result.ok) return result.error;
  return result.value === null
    ? "Bez množství"
    : `Celkem ${formatQuantity({ amount: result.value, unit: draft.unit })}`;
}

type Size = Parameters<typeof packageDraft>[0];

function Package({ row, size }: { readonly row: Row; readonly size: Size }) {
  const [draft, setDraft] = useState(() => packageDraft(size)(row));
  const { error, submit } = useSubmit();
  const save = () => submit(customPurchase({ row, draft, id: freshId }));
  return (
    <Page
      footer={<Button label="Potvrdit nákup" onPress={save} />}
      onBack={router.back}
      title="Vlastní balení"
    >
      <Pair>
        <Field
          keyboard="number"
          label="Počet"
          onChangeText={(count) => setDraft({ ...draft, count })}
          value={draft.count}
        />
        <Field
          keyboard="decimal"
          label="Obsah"
          onChangeText={(contents) => setDraft({ ...draft, contents })}
          placeholder="Volitelný"
          value={draft.contents}
        />
        <Field
          label="Jednotka"
          onChangeText={(unit) => setDraft({ ...draft, unit })}
          value={draft.unit}
        />
      </Pair>
      <Field
        label="Název balení"
        onChangeText={(label) => setDraft({ ...draft, label })}
        placeholder="Volitelné, např. Karton"
        value={draft.label}
      />
      <Note
        body={`Balení si zapamatujeme jen pro tuto položku: ${row.name}.`}
        title={total(draft)}
        tone="good"
      />
      {error !== "" && <Note title={error} tone="warn" />}
    </Page>
  );
}

/** L5: package count, contents, unit and optional name. Records the actual total. */
export function CustomScreen() {
  const params = useLocalSearchParams<{
    item?: string;
    unit?: string;
    amount?: string;
    sizeUnit?: string;
    label?: string;
  }>();
  const { list } = useHousehold();
  const row = findRow({ item: param(params.item), unit: param(params.unit) })(list.rows);
  if (Option.isNone(row)) return <Page onBack={router.back} title="Položka už není na seznamu" />;
  return <Package row={row.value} size={olderSize(params)} />;
}
