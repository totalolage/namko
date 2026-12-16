import * as Option from "effect/Option";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { Field } from "../../ui/field";
import { tactile } from "../../ui/haptics";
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
    ? t("Bez množství", "Без кількості")
    : t(
        `Celkem ${formatQuantity({ amount: result.value, unit: draft.unit })}`,
        `Разом ${formatQuantity({ amount: result.value, unit: draft.unit })}`,
      );
}

type Size = Parameters<typeof packageDraft>[0];

function Package({ row, size }: { readonly row: Row; readonly size: Size }) {
  const [draft, setDraft] = useState(() => packageDraft(size)(row));
  const { error, submit } = useSubmit(tactile(() => router.back()));
  const save = () => submit(customPurchase({ row, draft, id: freshId }));
  return (
    <Page
      footer={<Button label={t("Potvrdit nákup", "Підтвердити покупку")} onPress={save} />}
      onBack={router.back}
      title={t("Vlastní balení", "Власна упаковка")}
    >
      <Pair>
        <Field
          keyboard="number"
          label={t("Počet", "Кількість")}
          onChangeText={(count) => setDraft({ ...draft, count })}
          value={draft.count}
        />
        <Field
          keyboard="decimal"
          label={t("Obsah", "Вміст")}
          onChangeText={(contents) => setDraft({ ...draft, contents })}
          placeholder={t("Volitelný", "Необов’язково")}
          value={draft.contents}
        />
        <Field
          keyboard="unit"
          label={t("Jednotka", "Одиниця")}
          onChangeText={(unit) => setDraft({ ...draft, unit })}
          value={draft.unit}
        />
      </Pair>
      <Field
        label={t("Název balení", "Назва упаковки")}
        onChangeText={(label) => setDraft({ ...draft, label })}
        placeholder={t("Volitelné, např. Karton", "Необов’язково, напр., Коробка")}
        value={draft.label}
      />
      <Note
        body={t(
          `Balení si zapamatujeme jen pro tuto položku: ${row.name}.`,
          `Упаковку запам’ятаємо лише для цього товару: ${row.name}.`,
        )}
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
  if (Option.isNone(row))
    return (
      <Page
        onBack={router.back}
        title={t("Položka už není na seznamu", "Товару вже немає у списку")}
      />
    );
  return <Package row={row.value} size={olderSize(params)} />;
}
