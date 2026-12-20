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
import { AmountFields } from "./amount-fields";
import type { ItemDraft } from "./draft";
import type { Checked } from "./purchase";
import { closeItemSheet, useItemSave } from "./use-item-save";

interface BaseSheetProps {
  readonly item: string | undefined;
  readonly draft: ItemDraft;
  readonly setDraft: (draft: ItemDraft, timing?: "blur") => void;
  readonly onName: (name: string) => void;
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
  readonly onSubmit: () => void;
}

/** The household name first, then the quantity for this trip only. */
function Form(props: FormProps) {
  const { draft, setDraft } = props;
  const adding = props.mode === "add";
  return (
    <>
      <ItemPhotoTile item={props.item}>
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
        {t(
          "Název platí pro nákupy i recepty celé domácnosti.",
          "Назва спільна для покупок і рецептів усієї домівки.",
        )}
      </Text>
      <View className="mt-2 border-t border-line pt-4.5">
        <Text variant="title">{t("Jen pro tento nákup", "Лише для цієї покупки")}</Text>
      </View>
      <AmountFields
        item={props.item}
        draft={draft}
        onChange={setDraft}
        onFinish={adding ? undefined : props.onSubmit}
        unitHint={adding ? t("Např. l", "Напр., л") : t("Volitelná", "Необов’язково")}
      />
    </>
  );
}

function AddItemSheet(props: AddSheetProps) {
  const { error, save } = useItemSave();
  const shown = useIsFocused();
  if (!shown) return null;
  const submit = () => save(props.intents());
  return (
    <Sheet onClose={closeItemSheet} title={t("Přidat položku", "Додати товар")}>
      <Form {...props} onSubmit={submit} />
      <ErrorNote error={error} />
      <Button label={t("Přidat na seznam", "Додати до списку")} onPress={submit} />
    </Sheet>
  );
}

function EditItemSheet(props: EditSheetProps) {
  const shown = useIsFocused();
  if (!shown) return null;
  return (
    <Sheet onClose={props.onClose} title={t("Upravit položku", "Редагувати товар")}>
      <Form {...props} onSubmit={props.onFlush} />
      <ErrorNote error={props.error} />
    </Sheet>
  );
}

export function ItemSheet(props: ItemSheetProps) {
  return props.mode === "add" ? <AddItemSheet {...props} /> : <EditItemSheet {...props} />;
}
