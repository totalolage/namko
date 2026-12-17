import { useIsFocused } from "expo-router";
import { View } from "react-native";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { Field } from "../../ui/field";
import type { MenuOption } from "../../ui/select";
import { Sheet } from "../../ui/sheet";
import { Text } from "../../ui/text";
import type { Intent } from "../core";
import { ErrorNote } from "../error-note";
import { ItemPhotoTile } from "../plan/item-photo-field";
import type { Photo } from "../plan/photo";
import { photoSheetOpen } from "../plan/photo-choice";
import type { PhotoChoice } from "../plan/photo-controller";
import { ChoicePanel } from "../plan/photo-field";
import { choiceTitle, itemPhotoLabels, tileLabel } from "../plan/photo-labels";
import { useItemPhotoChoice } from "../plan/use-item-photo-choice";
import { AmountFields } from "./amount-fields";
import type { ItemDraft } from "./draft";
import type { Checked } from "./purchase";
import { closeItemSheet, useItemSave } from "./use-item-save";

interface ItemSheetProps {
  readonly mode: "add" | "edit";
  readonly draft: ItemDraft;
  readonly setDraft: (draft: ItemDraft) => void;
  readonly onName: (name: string) => void;
  readonly current: string;
  readonly photo: Photo | undefined;
  readonly onPhoto: (photo: Photo) => void;
  readonly intents: () => Checked<Intent | readonly Intent[]>;
  /** Household items matching the typed name; picking one links the draft to it. */
  readonly nameSuggestions?: () => readonly MenuOption[];
}

interface FormProps extends ItemSheetProps {
  readonly choice: PhotoChoice;
  readonly saving: boolean;
  readonly submit: () => void;
}

/** The household name and photo first, then the quantity for this trip only. */
function Form(props: FormProps) {
  const { draft, setDraft } = props;
  const adding = props.mode === "add";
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
          autoFocus={adding}
          placeholder={adding ? t("Např. jogurt", "Напр., йогурт") : ""}
          onChangeText={props.onName}
          {...(props.nameSuggestions === undefined ? {} : { suggestions: props.nameSuggestions })}
          {...(adding ? { onSubmit: props.submit } : {})}
          value={draft.name}
        />
      </ItemPhotoTile>
      <Text variant="small">
        {adding
          ? t(
              "Název a fotka se zobrazí v nákupech i receptech celé domácnosti.",
              "Назву й фото бачитимуть у покупках і рецептах усієї домівки.",
            )
          : t(
              "Název a fotka se změní v nákupech i receptech celé domácnosti.",
              "Назва і фото зміняться в покупках і рецептах усієї домівки.",
            )}
      </Text>
      <View className="mt-2 border-t border-line pt-4.5">
        <Text variant="title">{t("Jen pro tento nákup", "Лише для цієї покупки")}</Text>
      </View>
      <AmountFields
        draft={draft}
        onChange={setDraft}
        unitHint={adding ? t("Např. l", "Напр., л") : t("Volitelná", "Необов’язково")}
      />
    </>
  );
}

function editorTitle({ photo, current, draft, mode }: ItemSheetProps, choice: PhotoChoice) {
  if (!photoSheetOpen(choice.step))
    return mode === "add"
      ? t("Přidat položku", "Додати товар")
      : t("Upravit položku", "Редагувати товар");
  return choiceTitle({
    step: choice.step,
    title: tileLabel({
      labels: itemPhotoLabels(draft.name),
      hasPhoto: photo !== undefined || current !== "",
    }),
  });
}

/** Keep the draft and photo choices inside a single drawer or dialog. */
export function ItemSheet(props: ItemSheetProps) {
  const { error, pending, saving, onBusy, save } = useItemSave();
  const choice = useItemPhotoChoice({ name: props.draft.name, onPhoto: props.onPhoto, onBusy });
  const shown = useIsFocused();
  if (!shown) return null;
  const submit = () => save(props.intents(), props.photo);
  const choosing = photoSheetOpen(choice.step);
  return (
    <Sheet
      onBack={choosing ? choice.close : undefined}
      onClose={closeItemSheet}
      title={editorTitle(props, choice)}
    >
      {choosing ? (
        <ChoicePanel choice={choice} disabled={saving} />
      ) : (
        <>
          <Form {...props} choice={choice} saving={saving} submit={submit} />
          <ErrorNote error={error} />
          <Button
            disabled={pending}
            label={
              props.mode === "add"
                ? t("Přidat na seznam", "Додати до списку")
                : t("Uložit", "Зберегти")
            }
            onPress={submit}
          />
        </>
      )}
    </Sheet>
  );
}
