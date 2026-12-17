import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { useCallback, useReducer, useState } from "react";
import { View } from "react-native";
import type { FreshNameCheck } from "../../../../../packages/core/src/ingredient-creation";
import { unitLabel, unitNames } from "../../../../../packages/core/src/unit-catalog";
import { t } from "../../locale";
import { fork } from "../../runtime/request-intent";
import { Button } from "../../ui/button";
import { Field } from "../../ui/field";
import { Pair } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Sheet } from "../../ui/sheet";
import { Text } from "../../ui/text";
import { host } from "../session/app-session";
import { useHousehold } from "../session/hooks";
import { quantityText } from "../units/units";
import { ItemPhotoTile } from "./item-photo-field";
import {
  changeSheet,
  editItemName,
  editSheetDraft,
  type FreshItem,
  freshName,
  freshNameMessage,
  type PantryItemBaseline,
  type PantryItemContext,
  pantryItemIntents,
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
import type { ItemTarget } from "./photo-target";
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

export interface PantryItemProps {
  readonly item: string;
  readonly name: string;
  readonly onClose: () => void;
}

interface Form {
  readonly draft: SheetDraft;
  readonly change: (change: SheetChange) => void;
  readonly units: readonly string[];
  readonly choice: PhotoChoice;
  readonly check: FreshNameCheck;
  readonly current: string;
  readonly saving: boolean;
  readonly submit: () => void;
}

function useItemDraft<Initial>(
  target: ItemTarget,
  initial: Initial,
  init: (value: Initial) => SheetDraft,
): {
  readonly draft: SheetDraft;
  readonly change: (change: SheetChange) => void;
  readonly choice: PhotoChoice;
} {
  const [draft, change] = useReducer(
    (current: SheetDraft, next: SheetChange) => changeSheet(next)(current),
    initial,
    init,
  );
  const onBusy = useCallback((busy: boolean) => change({ kind: "busy", busy }), []);
  const onPhoto = useCallback((photo: Photo) => change({ kind: "photo", photo }), []);
  const choice = useItemPhotoChoice({ target, name: draft.name, onPhoto, onBusy });
  return { draft, change, choice };
}

const newItem = { kind: "new" } as const;

function useNewIngredient(props: NewIngredientProps): Form {
  const { list } = useHousehold();
  const units = unitNames(list.units);
  const { draft, change, choice } = useItemDraft(newItem, props.query, sheetDraft);
  const submit = () => {
    const item = sheetItem({ ...props, units })(draft);
    if (item.ok) props.onCreate({ ...item.value, item: props.id() });
    else change({ kind: "error", error: item.error });
  };
  return {
    draft,
    change,
    units,
    choice,
    check: freshName(props)(draft.name),
    current: "",
    saving: false,
    submit,
  };
}

interface PantrySave {
  readonly context: PantryItemContext;
  readonly draft: SheetDraft;
  readonly saving: boolean;
  readonly setSaving: (value: boolean) => void;
  readonly change: (change: SheetChange) => void;
  readonly onClose: () => void;
}

function submitPantryItem(input: PantrySave) {
  if (input.saving) return;
  const checked = pantryItemIntents(input.context)(input.draft);
  if (!checked.ok) return input.change({ kind: "error", error: checked.error });
  if (checked.value.length === 0) return input.onClose();
  input.setSaving(true);
  fork(
    Effect.forEach(checked.value, host.record, { discard: true, concurrency: 1 }).pipe(
      Effect.match({
        onSuccess: input.onClose,
        onFailure: () => {
          input.setSaving(false);
          input.change({
            kind: "error",
            error: t("Položku se nepodařilo uložit.", "Не вдалося зберегти товар."),
          });
        },
      }),
    ),
  );
}

function usePantryItem(props: PantryItemProps): Form {
  const { list } = useHousehold();
  const units = unitNames(list.units);
  const [baseline] = useState<PantryItemBaseline>(() => ({
    name: list.catalog.get(props.item) ?? props.name,
    packs: list.itemPacks.get(props.item) ?? [],
  }));
  const { draft, change, choice } = useItemDraft(
    { kind: "fixed", item: props.item },
    baseline,
    editSheetDraft,
  );
  const [saving, setSaving] = useState<boolean>(false);
  const context = { item: props.item, baseline, catalog: list.catalog, units };
  return {
    draft,
    change,
    units,
    choice,
    check: editItemName({ item: props.item, catalog: list.catalog })(draft.name),
    current: list.itemPhotos.get(props.item) ?? "",
    saving,
    submit: () =>
      submitPantryItem({ context, draft, saving, setSaving, change, onClose: props.onClose }),
  };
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
  readonly onExisting?: NewIngredientProps["onExisting"] | undefined;
}) {
  const { check, onExisting } = props;
  if (check.kind !== "existing") return null;
  return (
    <Note title={freshNameMessage(check)} tone="warn">
      {onExisting !== undefined && (
        <Button
          label={t(`Použít „${check.name}“`, `Використати «${check.name}»`)}
          onPress={() => onExisting(check)}
          size="fit"
          variant="link"
        />
      )}
    </Note>
  );
}

interface ShellProps {
  readonly form: Form;
  readonly title: string;
  readonly hint: string;
  readonly submitLabel: string;
  readonly onCancel: () => void;
  readonly onExisting?: NewIngredientProps["onExisting"];
}

function Details(props: ShellProps) {
  const { form } = props;
  const { draft } = form;
  const locked = draft.busy || form.saving;
  return (
    <>
      <ItemPhotoTile
        choice={form.choice}
        current={form.current}
        disabled={locked}
        name={draft.name}
        photo={draft.photo}
      >
        <Field
          label={t("Název", "Назва")}
          maxLength={256}
          onChangeText={(name) => form.change({ kind: "name", name })}
          onSubmit={form.submit}
          value={draft.name}
        />
      </ItemPhotoTile>
      <Duplicate check={form.check} onExisting={props.onExisting} />
      <Text variant="small">{props.hint}</Text>
      <Packs form={form} />
      {draft.error !== "" && <Note title={draft.error} tone="warn" />}
      <Button
        disabled={form.check.kind !== "ok" || locked}
        label={props.submitLabel}
        onPress={form.submit}
      />
      <Button
        disabled={form.saving}
        label={t("Zrušit", "Скасувати")}
        onPress={props.onCancel}
        variant="link"
      />
    </>
  );
}

const sheetTitle = (form: Form, title: string) =>
  photoSheetOpen(form.choice.step)
    ? choiceTitle({
        step: form.choice.step,
        title: tileLabel({
          labels: itemPhotoLabels(form.draft.name),
          hasPhoto: form.draft.photo !== undefined || form.current !== "",
        }),
      })
    : title;

function ItemFormSheet(props: ShellProps) {
  const { form } = props;
  const { choice } = form;
  const choosing = photoSheetOpen(choice.step);
  return (
    <Sheet
      onBack={choosing ? choice.close : undefined}
      onClose={props.onCancel}
      title={sheetTitle(form, props.title)}
    >
      {choosing ? <ChoicePanel choice={choice} disabled={form.saving} /> : <Details {...props} />}
    </Sheet>
  );
}

/**
 * Creates an ingredient for one recipe row: a refined name, an optional photo and common pack
 * sizes. Nothing reaches the household until the recipe saves; closing it changes nothing.
 */
export function NewIngredientSheet(props: NewIngredientProps) {
  const form = useNewIngredient(props);
  return (
    <ItemFormSheet
      form={form}
      hint={t(
        "Surovina se přidá do domácnosti, až recept uložíte.",
        "Інгредієнт додасться до домівки, коли збережете рецепт.",
      )}
      onCancel={props.onCancel}
      onExisting={props.onExisting}
      submitLabel={t("Přidat surovinu", "Додати інгредієнт")}
      title={t("Nová surovina", "Новий інгредієнт")}
    />
  );
}

/**
 * Edits an existing household item's name, photo and common pack sizes across the household
 * without altering any recipe or shopping list quantities.
 */
export function PantryItemSheet(props: PantryItemProps) {
  const form = usePantryItem(props);
  return (
    <ItemFormSheet
      form={form}
      hint={t(
        "Název, fotka a běžná balení se změní v nákupech i receptech celé domácnosti.",
        "Назва, фото й звичні упаковки зміняться в покупках і рецептах усієї домівки.",
      )}
      onCancel={props.onClose}
      submitLabel={t("Uložit", "Зберегти")}
      title={t("Upravit položku", "Редагувати товар")}
    />
  );
}
