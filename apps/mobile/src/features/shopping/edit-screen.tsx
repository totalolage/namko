import * as Option from "effect/Option";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { Field } from "../../ui/field";
import { Note } from "../../ui/note";
import { Sheet } from "../../ui/sheet";
import { Text } from "../../ui/text";
import type { Row } from "../core";
import { param } from "../params";
import { ItemPhotoTile } from "../plan/item-photo-field";
import type { Photo } from "../plan/photo";
import { photoSheetOpen } from "../plan/photo-choice";
import type { PhotoChoice } from "../plan/photo-controller";
import { ChoicePanel } from "../plan/photo-field";
import { choiceTitle, itemPhotoLabels, tileLabel } from "../plan/photo-labels";
import { useItemPhotoChoice } from "../plan/use-item-photo-choice";
import { useHousehold } from "../session/hooks";
import { AmountFields } from "./amount-fields";
import { draftOf, editIntents, type ItemDraft } from "./draft";
import { findRow } from "./list-view";
import { useItemSave } from "./use-item-save";

interface FormProps {
  readonly draft: ItemDraft;
  readonly setDraft: (draft: ItemDraft) => void;
  readonly choice: PhotoChoice;
  readonly current: string;
  readonly photo: Photo | undefined;
  readonly saving: boolean;
}

/** The household name and photo first, then the quantity for this trip only. */
function Form(props: FormProps) {
  const { draft, setDraft } = props;
  return (
    <>
      <ItemPhotoTile
        choice={props.choice}
        current={props.current}
        disabled={props.saving}
        name={draft.name}
        photo={props.photo}
      >
        <Field
          label={t("Název", "Назва")}
          maxLength={256}
          onChangeText={(name) => setDraft({ ...draft, name })}
          value={draft.name}
        />
      </ItemPhotoTile>
      <Text variant="small">
        {t(
          "Název a fotka se změní v nákupech i receptech celé domácnosti.",
          "Назва і фото зміняться в покупках і рецептах усієї домівки.",
        )}
      </Text>
      <View className="mt-2 border-t border-line pt-4.5">
        <Text variant="title">{t("Jen pro tento nákup", "Лише для цієї покупки")}</Text>
      </View>
      <AmountFields draft={draft} onChange={setDraft} unitHint={t("Volitelná", "Необов’язково")} />
    </>
  );
}

function useEditor(row: Row, current: string) {
  const [baseline] = useState(() => draftOf(row));
  const [draft, setDraft] = useState(baseline);
  const [photo, setPhoto] = useState<Photo | undefined>(undefined);
  const { error, pending, saving, onBusy, save } = useItemSave();
  const choice = useItemPhotoChoice({ name: draft.name, onPhoto: setPhoto, onBusy });
  return {
    form: { current, draft, setDraft, photo, choice, saving },
    error,
    pending,
    submit: () => save(editIntents({ ...draft, baseline })(row), photo),
  };
}

function editorTitle({ photo, current, draft, choice }: FormProps) {
  if (!photoSheetOpen(choice.step)) return t("Upravit položku", "Редагувати товар");
  return choiceTitle({
    step: choice.step,
    title: tileLabel({
      labels: itemPhotoLabels(draft.name),
      hasPhoto: photo !== undefined || current !== "",
    }),
  });
}

/** The same sheet owns both steps so unsaved typing survives a photo choice. */
function Editor(props: { readonly row: Row; readonly current: string; readonly shown: boolean }) {
  const { form, error, pending, submit } = useEditor(props.row, props.current);
  if (!props.shown) return null;
  const choosing = photoSheetOpen(form.choice.step);
  return (
    <Sheet
      onBack={choosing ? form.choice.close : undefined}
      onClose={router.back}
      title={editorTitle(form)}
    >
      {choosing ? (
        <ChoicePanel choice={form.choice} disabled={form.saving} />
      ) : (
        <>
          <Form {...form} />
          {error !== "" && <Note title={error} tone="warn" />}
          <Button disabled={pending} label={t("Uložit", "Зберегти")} onPress={submit} />
        </>
      )}
    </Sheet>
  );
}

/** L3: rename the household item, change its photo or this trip's amount. */
export function EditScreen() {
  const params = useLocalSearchParams<{ item?: string; unit?: string }>();
  const { list } = useHousehold();
  const row = findRow({ item: param(params.item), unit: param(params.unit) })(list.rows);
  // Leaving the route hides the sheet; the draft stays for the return.
  const shown = useIsFocused();
  if (Option.isNone(row))
    return shown ? (
      <Sheet
        onClose={router.back}
        title={t("Položka už není na seznamu", "Товару вже немає у списку")}
      >
        {null}
      </Sheet>
    ) : null;
  return (
    <Editor
      current={list.itemPhotos.get(row.value.item) ?? ""}
      key={`${row.value.item}:${row.value.unit}`}
      row={row.value}
      shown={shown}
    />
  );
}
