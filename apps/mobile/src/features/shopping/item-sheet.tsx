import { useIsFocused } from "expo-router";
import type { ReactNode } from "react";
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
import type { ItemTarget } from "../plan/photo-target";
import { useItemPhotoChoice } from "../plan/use-item-photo-choice";
import { AmountFields } from "./amount-fields";
import type { ItemDraft } from "./draft";
import type { Checked } from "./purchase";
import { closeItemSheet, useItemSave } from "./use-item-save";

interface BaseSheetProps {
  readonly target: ItemTarget;
  readonly draft: ItemDraft;
  readonly setDraft: (draft: ItemDraft, timing?: "blur") => void;
  readonly onName: (name: string) => void;
  readonly current: string;
  readonly photo: Photo | undefined;
  readonly onPhoto: (photo: Photo) => void;
  readonly onPhotoSaved?: () => void;
  /** Household items matching the typed name; picking one links the draft to it. */
  readonly nameSuggestions?: () => readonly MenuOption[];
}

interface AddSheetProps extends BaseSheetProps {
  readonly mode: "add";
  readonly intents: () => Checked<Intent | readonly Intent[]>;
}

interface EditSheetProps extends BaseSheetProps {
  readonly mode: "edit";
  readonly error: string;
  readonly onClose: () => void;
  readonly onFlush: () => void;
}

type ItemSheetProps = AddSheetProps | EditSheetProps;

interface FormProps extends BaseSheetProps {
  readonly mode: "add" | "edit";
  readonly choice: PhotoChoice;
  readonly saving: boolean;
  readonly onSubmit: () => void;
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
          onSubmit={props.onSubmit}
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
        onFinish={adding ? undefined : props.onSubmit}
        unitHint={adding ? t("Např. l", "Напр., л") : t("Volitelná", "Необов’язково")}
      />
    </>
  );
}

function editorTitle(
  props: Pick<ItemSheetProps, "photo" | "current" | "draft" | "mode">,
  choice: PhotoChoice,
) {
  if (!photoSheetOpen(choice.step))
    return props.mode === "add"
      ? t("Přidat položku", "Додати товар")
      : t("Upravit položku", "Редагувати товар");
  return choiceTitle({
    step: choice.step,
    title: tileLabel({
      labels: itemPhotoLabels(props.draft.name),
      hasPhoto: props.photo !== undefined || props.current !== "",
    }),
  });
}

function SheetFrame(props: {
  readonly title: string;
  readonly choice: PhotoChoice;
  readonly saving: boolean;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const choosing = photoSheetOpen(props.choice.step);
  return (
    <Sheet
      onBack={choosing ? props.choice.close : undefined}
      onClose={props.onClose}
      title={props.title}
    >
      {choosing ? <ChoicePanel choice={props.choice} disabled={props.saving} /> : props.children}
    </Sheet>
  );
}

function AddItemSheet(props: AddSheetProps) {
  const { error, pending, saving, onBusy, save } = useItemSave();
  const choice = useItemPhotoChoice({
    target: props.target,
    name: props.draft.name,
    onPhoto: props.onPhoto,
    onSaved: props.onPhotoSaved,
    onBusy,
  });
  const shown = useIsFocused();
  if (!shown) return null;
  const submit = () => save(props.intents(), props.photo);
  return (
    <SheetFrame
      choice={choice}
      onClose={closeItemSheet}
      saving={saving}
      title={editorTitle(props, choice)}
    >
      <Form {...props} choice={choice} onSubmit={submit} saving={saving} />
      <ErrorNote error={error} />
      <Button
        disabled={pending}
        label={t("Přidat na seznam", "Додати до списку")}
        onPress={submit}
      />
    </SheetFrame>
  );
}

function EditItemSheet(props: EditSheetProps) {
  const choice = useItemPhotoChoice({
    target: props.target,
    name: props.draft.name,
    onPhoto: props.onPhoto,
    onSaved: props.onPhotoSaved,
  });
  const shown = useIsFocused();
  if (!shown) return null;
  return (
    <SheetFrame
      choice={choice}
      onClose={props.onClose}
      saving={false}
      title={editorTitle(props, choice)}
    >
      <Form {...props} choice={choice} onSubmit={props.onFlush} saving={false} />
      <ErrorNote error={props.error} />
    </SheetFrame>
  );
}

/** Keep the draft and photo choices inside a single drawer or dialog. */
export function ItemSheet(props: ItemSheetProps) {
  return props.mode === "add" ? <AddItemSheet {...props} /> : <EditItemSheet {...props} />;
}
