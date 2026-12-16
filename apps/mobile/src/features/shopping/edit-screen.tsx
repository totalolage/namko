import * as Option from "effect/Option";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, View } from "react-native";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { Page, Pair } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Text } from "../../ui/text";
import type { Row } from "../core";
import { param } from "../params";
import { ItemPhotoField } from "../plan/item-photo-field";
import type { Photo } from "../plan/photo";
import { useHousehold, useSend } from "../session/hooks";
import { AmountFields } from "./amount-fields";
import { draftOf, editIntents, moveIntent } from "./draft";
import { findRow } from "./list-view";
import { useItemSave } from "./use-item-save";
import { useRemove } from "./use-remove";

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

function Editor(props: {
  readonly row: Row;
  readonly rows: readonly Row[];
  readonly current: string;
}) {
  const { row, rows } = props;
  const remove = useRemove();
  const [initial] = useState(() => draftOf(row));
  const [draft, setDraft] = useState(initial);

  const [photo, setPhoto] = useState<Photo | undefined>(undefined);
  const { error, pending, saving, onBusy, save } = useItemSave();
  return (
    <Page
      footer={
        <Button
          disabled={pending}
          label={t("Uložit", "Зберегти")}
          onPress={() =>
            save(
              editIntents({ ...draft, photoBaseline: photo === undefined ? undefined : initial })(
                row,
              ),
              photo,
            )
          }
        />
      }
      onBack={router.back}
      title={row.name}
    >
      <ItemPhotoField
        current={props.current}
        disabled={saving}
        name={row.name}
        onBusy={onBusy}
        onPhoto={setPhoto}
        photo={photo}
      >
        <Text variant="small">
          {t("Fotka se ukáže v nákupech i v receptech.", "Фото з’явиться в покупках і в рецептах.")}
        </Text>
      </ItemPhotoField>
      <Text variant="small">{t("Na tento nákup", "На цю покупку")}</Text>
      <AmountFields draft={draft} onChange={setDraft} unitHint={t("Volitelná", "Необов’язково")} />
      {error !== "" && <Note title={error} tone="warn" />}
      <TripOrder row={row} rows={rows} />
      <Button
        disabled={pending}
        label={t("Odebrat ze seznamu", "Прибрати зі списку")}
        onPress={() => {
          remove(row);
          router.back();
        }}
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
  const focused = useIsFocused();
  const missing = t("Položka už není na seznamu", "Товару вже немає у списку");
  return (
    <Modal
      accessibilityLabel={Option.isSome(row) ? row.value.name : missing}
      onRequestClose={() => router.back()}
      transparent
      visible={focused}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "android" ? "padding" : undefined}
        className="flex-1 items-center justify-center bg-black/40 p-3"
      >
        <View className="max-h-170 w-full max-w-xl flex-1 overflow-hidden rounded-hero bg-paper">
          {Option.isNone(row) ? (
            <Page onBack={router.back} title={missing} />
          ) : (
            <Editor
              current={list.itemPhotos.get(row.value.item) ?? ""}
              key={`${row.value.item}:${row.value.unit}`}
              row={row.value}
              rows={list.rows}
            />
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
