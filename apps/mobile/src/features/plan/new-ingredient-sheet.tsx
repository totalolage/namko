import * as Effect from "effect/Effect";
import { useCallback, useReducer, useRef, useState } from "react";
import type { FreshNameCheck } from "../../../../../packages/core/src/ingredient-creation";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { Field } from "../../ui/field";
import { Note } from "../../ui/note";
import { Sheet } from "../../ui/sheet";
import { Text } from "../../ui/text";
import type { AutosaveOutcome } from "../autosave";
import { host } from "../session/app-session";
import { useHousehold } from "../session/hooks";
import { useAutosave } from "../use-autosave";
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
  readonly item?: string | undefined;
  readonly draft: SheetDraft;
  readonly change: (change: SheetChange) => void;
  readonly choice: PhotoChoice;
  readonly check: FreshNameCheck;
  readonly current: string;
  readonly flush?: (() => void) | undefined;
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
  const { draft, change, choice } = useItemDraft(newItem, props.query, sheetDraft);
  const submit = () => {
    const item = sheetItem(props)(draft);
    if (item.ok) props.onCreate({ ...item.value, item: props.id() });
    else change({ kind: "error", error: item.error });
  };
  return {
    draft,
    change,
    choice,
    check: freshName(props)(draft.name),
    current: "",
    submit,
  };
}

interface PantrySave {
  readonly context: PantryItemContext;
  readonly draft: SheetDraft;
}

const persistPantry = Effect.fn("pantry.save")(function* (
  latest: { readonly current: PantrySave },
  saved: { current: PantryItemBaseline },
) {
  const { context, draft } = latest.current;
  const edits = pantryItemIntents({ ...context, baseline: saved.current })({
    ...draft,
    busy: false,
  });
  if (!edits.ok) return { kind: "invalid", error: edits.error } as const;
  if (edits.value.length === 0) return { kind: "noop" } as const;
  yield* Effect.forEach(edits.value, host.record, { discard: true, concurrency: 1 });
  for (const edit of edits.value) {
    if (edit.kind === "set" && edit.name !== undefined) saved.current = { name: edit.name };
  }
  return { kind: "saved" } as const;
});

function usePantryAutosave(input: PantrySave) {
  const latest = useRef(input);
  latest.current = input;
  const saved = useRef(input.context.baseline);
  return useAutosave(() =>
    persistPantry(latest, saved).pipe(
      Effect.orElseSucceed(
        (): AutosaveOutcome => ({
          kind: "failed",
          error: t("Položku se nepodařilo uložit.", "Не вдалося зберегти товар."),
        }),
      ),
    ),
  );
}

function usePantryItem(props: PantryItemProps): Form {
  const { list } = useHousehold();
  const [baseline] = useState<PantryItemBaseline>(() => ({
    name: list.catalog.get(props.item) ?? props.name,
  }));
  const { draft, change, choice } = useItemDraft(
    { kind: "fixed", item: props.item },
    baseline,
    editSheetDraft,
  );

  const context = { item: props.item, baseline, catalog: list.catalog };
  const { schedule, flush, error } = usePantryAutosave({ context, draft });
  return {
    item: props.item,
    draft: error === "" ? draft : { ...draft, error },
    change: (event) => {
      change(event);
      schedule();
    },
    choice,
    check: editItemName(context)(draft.name),
    current: list.itemPhotos.get(props.item) ?? "",
    flush,
    submit: flush,
  };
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
  readonly submitLabel?: string;
  readonly onCancel: () => void;
  readonly onExisting?: NewIngredientProps["onExisting"];
}

function Details(props: ShellProps) {
  const { form } = props;
  const { draft } = form;
  const locked = draft.busy;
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
          onBlur={form.flush}
          onSubmit={form.submit}
          value={draft.name}
        />
      </ItemPhotoTile>
      <Duplicate check={form.check} onExisting={props.onExisting} />
      <Text variant="small">{props.hint}</Text>
      {draft.error !== "" && <Note title={draft.error} tone="warn" />}
      {props.submitLabel !== undefined && (
        <>
          <Button
            disabled={form.check.kind !== "ok" || locked}
            label={props.submitLabel}
            onPress={form.submit}
          />
          <Button label={t("Zrušit", "Скасувати")} onPress={props.onCancel} variant="link" />
        </>
      )}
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
      {choosing ? <ChoicePanel choice={choice} disabled={false} /> : <Details {...props} />}
    </Sheet>
  );
}

/**
 * Creates an ingredient for one recipe row: a refined name and an optional photo.
 * Nothing reaches the household until the recipe saves; closing it changes nothing.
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
 * Edits an existing household item's name and photo across the household
 * without altering any recipe or shopping list quantities.
 */
export function PantryItemSheet(props: PantryItemProps) {
  const form = usePantryItem(props);
  return (
    <ItemFormSheet
      form={form}
      hint={t(
        "Název a fotka se změní v nákupech i receptech celé domácnosti.",
        "Назва й фото зміняться в покупках і рецептах усієї домівки.",
      )}
      onCancel={() => {
        form.submit();
        props.onClose();
      }}
      title={t("Upravit položku", "Редагувати товар")}
    />
  );
}
