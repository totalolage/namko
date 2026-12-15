import * as Option from "effect/Option";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { Page, Pair } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Text } from "../../ui/text";
import type { Row } from "../core";
import { param } from "../params";
import { useHousehold, useSend } from "../session/hooks";
import { useSubmit } from "../use-submit";
import { AmountFields } from "./amount-fields";
import { draftOf, editIntents, moveIntent, removeIntent } from "./draft";
import { findRow } from "./list-view";

function TripOrder({ row, rows }: { readonly row: Row; readonly rows: readonly Row[] }) {
  const send = useSend();
  const move = (direction: "up" | "down") =>
    Option.map(moveIntent({ rows, row, direction }), (intent) => send(intent));
  return (
    <>
      <Text variant="title">{t("Pořadí v seznamu", "Порядок у списку")}</Text>
      <Pair>
        <Button
          accessibilityLabel={t("Posunout výš", "Перемістити вище")}
          label={t("↑ Výš", "↑ Вище")}
          onPress={() => move("up")}
          size="fit"
          variant="plain"
        />
        <Button
          accessibilityLabel={t("Posunout níž", "Перемістити нижче")}
          label={t("↓ Níž", "↓ Нижче")}
          onPress={() => move("down")}
          size="fit"
          variant="plain"
        />
      </Pair>
      <Text>
        {t(
          "Pořadí platí jen pro tento nákup. Příští nákup se řídí tím, jak položky odškrtáváte.",
          "Порядок діє лише для цієї покупки. Наступного разу він підлаштується під те, як ви відмічаєте товари.",
        )}
      </Text>
    </>
  );
}

function Editor({ row, rows }: { readonly row: Row; readonly rows: readonly Row[] }) {
  const [draft, setDraft] = useState(() => draftOf(row));
  const { error, submit } = useSubmit();
  return (
    <Page
      footer={
        <Button label={t("Uložit", "Зберегти")} onPress={() => submit(editIntents(draft)(row))} />
      }
      onBack={router.back}
      title={row.name}
    >
      <Text variant="small">{t("Na tento nákup", "На цю покупку")}</Text>
      <AmountFields draft={draft} onChange={setDraft} unitHint={t("Volitelná", "Необов’язково")} />
      {error !== "" && <Note title={error} tone="warn" />}
      <TripOrder row={row} rows={rows} />
      <Button
        label={t("Odebrat ze seznamu", "Прибрати зі списку")}
        onPress={() => submit({ ok: true, value: removeIntent(row) })}
        variant="mild"
      />
    </Page>
  );
}

/** L3: change the amount, move for this trip or remove the row. */
export function EditScreen() {
  const params = useLocalSearchParams<{ item?: string; unit?: string }>();
  const { list } = useHousehold();
  const row = findRow({ item: param(params.item), unit: param(params.unit) })(list.rows);
  if (Option.isNone(row))
    return (
      <Page
        onBack={router.back}
        title={t("Položka už není na seznamu", "Товару вже немає у списку")}
      />
    );
  return <Editor key={`${row.value.item}:${row.value.unit}`} row={row.value} rows={list.rows} />;
}
