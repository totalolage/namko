import * as Arr from "effect/Array";
import { useCallback, useReducer } from "react";
import { View } from "react-native";
import type { FreshNameCheck } from "../../../../../packages/core/src/ingredient-creation";
import { unitLabel, unitNames } from "../../../../../packages/core/src/unit-catalog";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { Field } from "../../ui/field";
import { Pair } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Sheet } from "../../ui/sheet";
import { Text } from "../../ui/text";
import { useHousehold } from "../session/hooks";
import { quantityText } from "../units/units";
import { ItemPhotoTile } from "./item-photo-field";
import {
  changeSheet,
  type FreshItem,
  freshName,
  freshNameMessage,
  type SheetChange,
  type SheetDraft,
  sheetDraft,
  sheetItem,
} from "./new-ingredient";
import type { Photo } from "./photo";
import { photoSheetOpen } from "./photo-choice";
import type { PhotoChoice } from "./photo-controller";
import { ChoicePanel } from "./photo-field";
import { choiceTitle, itemPhotoLabels, tileLabel } from "./photo-labels";
import { UnitField } from "./unit-field";
import { useItemPhotoChoice } from "./use-item-photo-choice";

export interface NewIngredientProps {
  /** The search text the person chose to create. */
  readonly query: string;
  readonly catalog: ReadonlyMap<string, string>;
  readonly fresh: readonly FreshItem[];
  readonly id: () => string;
  /** Closes without changing the row. */
  readonly onCancel: () => void;
  readonly onCreate: (fresh: FreshItem) => void;
  /** Chooses the household or draft item the refined name turned out to be. */
  readonly onExisting: (match: { readonly item: string; readonly name: string }) => void;
}

interface Form {
  readonly draft: SheetDraft;
  readonly change: (change: SheetChange) => void;
  readonly units: readonly string[];
  readonly choice: PhotoChoice;
  readonly check: FreshNameCheck;
  readonly create: () => void;
}

const newItem = { kind: "new" } as const;

function useNewIngredient(props: NewIngredientProps): Form {
  const { list } = useHousehold();
  const units = unitNames(list.units);
  const [draft, change] = useReducer(
    (current: SheetDraft, next: SheetChange) => changeSheet(next)(current),
    props.query,
    sheetDraft,
  );
  const onBusy = useCallback((busy: boolean) => change({ kind: "busy", busy }), []);
  const onPhoto = useCallback((photo: Photo) => change({ kind: "photo", photo }), []);
  const choice = useItemPhotoChoice({ target: newItem, name: draft.name, onPhoto, onBusy });
  const create = () => {
    const item = sheetItem({ ...props, units })(draft);
    if (item.ok) props.onCreate({ ...item.value, item: props.id() });
    else change({ kind: "error", error: item.error });
  };
  return { draft, change, units, choice, check: freshName(props)(draft.name), create };
}

function PackFields({ form }: { readonly form: Form }) {
  const { draft, change } = form;
  return (
    <Pair>
      <View className="flex-1 basis-28">
        <Field
          keyboard="decimal"
          label={t("Velikost", "Розмір")}
          onChangeText={(amount) => change({ kind: "pack", pack: { amount } })}
          placeholder={t("Např. 500", "Напр., 500")}
          value={draft.pack.amount}
        />
      </View>
      <View className="flex-1 basis-40">
        <UnitField
          amount={draft.pack.amount}
          onChange={(unit) => change({ kind: "pack", pack: { unit } })}
          placeholder={t("Např. g", "Напр., г")}
          unit={draft.pack.unit}
        />
      </View>
    </Pair>
  );
}

/** Common pack sizes: each listed size can be removed, and a typed one added. */
function Packs({ form }: { readonly form: Form }) {
  const { list } = useHousehold();
  const { draft, change } = form;
  const quantity = quantityText((unit, amount) => unitLabel(list.units, unit, amount));
  return (
    <View className="gap-3 border-t border-line pt-4">
      <Text variant="strong">
        {t("Běžná balení (volitelné)", "Звичні упаковки (необов’язково)")}
      </Text>
      {Arr.map(draft.packs, (pack, index) => (
        <View
          className="flex-row items-center justify-between gap-2"
          key={`${pack.amount}:${pack.unit}`}
        >
          <Text variant="strong">{quantity(pack)}</Text>
          <Button
            accessibilityLabel={t(`Odebrat ${quantity(pack)}`, `Прибрати ${quantity(pack)}`)}
            label={t("Odebrat", "Прибрати")}
            onPress={() => change({ kind: "remove", index })}
            size="fit"
            variant="link"
          />
        </View>
      ))}
      <PackFields form={form} />
      <Button
        label={t("+ Přidat balení", "+ Додати упаковку")}
        onPress={() => change({ kind: "add", units: form.units })}
        variant="plain"
      />
    </View>
  );
}

/** Offers the item the refined name already belongs to instead of a duplicate. */
function Duplicate(props: {
  readonly check: FreshNameCheck;
  readonly onExisting: NewIngredientProps["onExisting"];
}) {
  const { check } = props;
  if (check.kind !== "existing") return null;
  return (
    <Note title={freshNameMessage(check)} tone="warn">
      <Button
        label={t(`Použít „${check.name}“`, `Використати «${check.name}»`)}
        onPress={() => props.onExisting(check)}
        size="fit"
        variant="link"
      />
    </Note>
  );
}

function Details(props: { readonly form: Form; readonly owner: NewIngredientProps }) {
  const { form } = props;
  const { draft } = form;
  return (
    <>
      <ItemPhotoTile
        choice={form.choice}
        current=""
        disabled={draft.busy}
        name={draft.name}
        photo={draft.photo}
      >
        <Field
          label={t("Název", "Назва")}
          maxLength={256}
          onChangeText={(name) => form.change({ kind: "name", name })}
          onSubmit={form.create}
          value={draft.name}
        />
      </ItemPhotoTile>
      <Duplicate check={form.check} onExisting={props.owner.onExisting} />
      <Text variant="small">
        {t(
          "Surovina se přidá do domácnosti, až recept uložíte.",
          "Інгредієнт додасться до домівки, коли збережете рецепт.",
        )}
      </Text>
      <Packs form={form} />
      {draft.error !== "" && <Note title={draft.error} tone="warn" />}
      <Button
        disabled={form.check.kind !== "ok" || draft.busy}
        label={t("Přidat surovinu", "Додати інгредієнт")}
        onPress={form.create}
      />
      <Button label={t("Zrušit", "Скасувати")} onPress={props.owner.onCancel} variant="link" />
    </>
  );
}

const sheetTitle = (form: Form) =>
  photoSheetOpen(form.choice.step)
    ? choiceTitle({
        step: form.choice.step,
        title: tileLabel({
          labels: itemPhotoLabels(form.draft.name),
          hasPhoto: form.draft.photo !== undefined,
        }),
      })
    : t("Nová surovina", "Новий інгредієнт");

/**
 * Creates an ingredient for one recipe row: a refined name, an optional photo and common pack
 * sizes. Nothing reaches the household until the recipe saves; closing it changes nothing.
 */
export function NewIngredientSheet(props: NewIngredientProps) {
  const form = useNewIngredient(props);
  const { choice } = form;
  const choosing = photoSheetOpen(choice.step);
  return (
    <Sheet
      onBack={choosing ? choice.close : undefined}
      onClose={props.onCancel}
      title={sheetTitle(form)}
    >
      {choosing ? (
        <ChoicePanel choice={choice} disabled={false} />
      ) : (
        <Details form={form} owner={props} />
      )}
    </Sheet>
  );
}
