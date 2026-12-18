import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { useState } from "react";
import { View } from "react-native";
import { t } from "../../locale";
import { Icon } from "../../ui/art";
import { Button } from "../../ui/button";
import { Checkbox } from "../../ui/checkbox";
import { Field } from "../../ui/field";
import { Sheet } from "../../ui/sheet";
import { Text } from "../../ui/text";
import type { Recipe } from "../core";
import { ErrorNote } from "../error-note";
import { freshId } from "../ids";
import { useHousehold } from "../session/hooks";
import { toTaste } from "../units/units";
import { type FreshItem, ingredientSuggestions, nameSuggestions } from "./new-ingredient";
import { NewIngredientSheet } from "./new-ingredient-sheet";
import { PhotoSurface } from "./photo-surface";
import {
  chosen,
  type IngredientDraft,
  type RecipeDraft,
  rowExtraUnits,
  rowQuery,
  searched,
  withFresh,
  withNewRow,
  withRow,
} from "./plan";
import { UnitField } from "./unit-field";
import { type RecipeUpdate, useRecipeAutosave } from "./use-recipe-editor";

type Update = RecipeUpdate;
type RowChange = (edit: (line: IngredientDraft) => IngredientDraft, timing?: "blur") => void;

interface RowProps {
  readonly draft: IngredientDraft;
  readonly fresh: RecipeDraft["fresh"];
}

/** Read-only, including while a photo is still staged in the recipe draft. */
function IngredientPreview({ draft, fresh = [] }: RowProps) {
  const { list } = useHousehold();
  const item = draft.item;
  const photo = Option.getOrUndefined(Arr.findFirst(fresh, (f) => f.item === item))?.photo;
  const id = item === undefined ? "" : (list.itemPhotos.get(item) ?? "");
  return (
    <View
      testID="ingredient-preview"
      className="w-[30%] max-w-32 self-stretch overflow-hidden rounded-2xl"
    >
      <PreviewContent id={id} photo={photo} />
    </View>
  );
}

function PreviewContent({
  id,
  photo,
}: {
  readonly id: string;
  readonly photo: FreshItem["photo"];
}) {
  if (id !== "" || photo !== undefined) return <PhotoSurface compact id={id} photo={photo} />;
  return (
    <View className="flex-1 items-center justify-center bg-soft">
      <Icon name="pot" size={28} />
    </View>
  );
}

function IngredientFields(
  props: RowProps & {
    readonly embedded?: boolean;
    readonly extraUnits?: readonly string[] | undefined;
    readonly onChange: RowChange;
    /** A typed name or unit finished: autosave may check it now. */
    readonly onFinish?: (() => void) | undefined;
    readonly createNew: (name: string) => void;
  },
) {
  const { draft, onChange } = props;
  const { list } = useHousehold();
  return (
    <View className="flex-row gap-3">
      <IngredientPreview draft={draft} fresh={props.fresh} />
      <View className="min-w-0 flex-1 gap-1.5">
        <Field
          labelPosition={props.embedded === true ? "hidden" : "border"}
          dropdown
          label={t("Surovina", "Інгредієнт")}
          onBlur={props.onFinish}
          onChangeText={(name) => onChange(searched(name), "blur")}
          placeholder={t("Vyhledat nebo přidat", "Знайти або додати")}
          suggestions={() =>
            nameSuggestions({
              ...ingredientSuggestions({
                query: rowQuery(draft),
                catalog: list.catalog,
                fresh: props.fresh ?? [],
              }),
              choose: (match) => onChange(chosen(match)),
              createNew: props.createNew,
            })
          }
          value={draft.name}
        />
        <View className="flex-row flex-wrap items-end gap-x-3 gap-y-1">
          {!draft.toTaste && (
            <View className="min-w-0 grow shrink basis-52 flex-row gap-2">
              <Field
                labelPosition="border"
                keyboard="decimal"
                label={t("Množství", "Кількість")}
                onChangeText={(amount) => onChange((line) => ({ ...line, amount }))}
                value={draft.amount}
              />
              <UnitField
                border
                extraUnits={props.extraUnits}
                item={draft.item}
                placeholder=""
                amount={draft.amount}
                onBlur={props.onFinish}
                onChange={(unit, timing) => onChange((line) => ({ ...line, unit }), timing)}
                unit={draft.unit}
              />
            </View>
          )}
          {props.embedded !== true && <Taste draft={draft} onChange={onChange} />}
        </View>
      </View>
    </View>
  );
}

function Taste(props: { readonly draft: IngredientDraft; readonly onChange: RowChange }) {
  return (
    <Checkbox
      checked={props.draft.toTaste}
      label={toTaste()}
      onChange={(checked) => props.onChange((line) => ({ ...line, toTaste: checked }))}
    />
  );
}

const rowUpdate =
  (update: Update, index: number): RowChange =>
  (edit, timing) =>
    update(withRow({ index, edit }), timing);

/** The row whose typed name is being created. */
interface Creating {
  readonly index: number;
  readonly query: string;
}

/** Stages the created item on its row, or chooses the existing one the name turned out to be. */
function CreateSheet(props: {
  readonly creating: Creating;
  readonly fresh: RecipeDraft["fresh"];
  readonly update: Update;
  readonly close: () => void;
}) {
  const { creating, update, close } = props;
  const { list } = useHousehold();
  return (
    <NewIngredientSheet
      catalog={list.catalog}
      fresh={props.fresh ?? []}
      id={freshId}
      onCancel={close}
      onCreate={(fresh) => {
        update(withFresh({ index: creating.index, fresh }));
        close();
      }}
      onExisting={(match) => {
        rowUpdate(update, creating.index)(chosen(match));
        close();
      }}
      query={creating.query}
    />
  );
}

function useCreation(draft: RecipeDraft, update: Update) {
  const [creating, setCreating] = useState<Creating | undefined>(undefined);
  const create = (index: number) => (query: string) => setCreating({ index, query });
  const sheet =
    creating === undefined ? null : (
      <CreateSheet
        creating={creating}
        fresh={draft.fresh}
        update={update}
        close={() => setCreating(undefined)}
      />
    );
  return { create, sheet };
}

/**
 * The recipe's ingredient rows. Each row names a household item chosen from the search or one
 * created in a sheet; the editor never renames an item or changes its photo.
 */
export function IngredientList(props: {
  readonly draft: RecipeDraft;
  readonly update: Update;
  readonly onFinish?: (() => void) | undefined;
}) {
  const { draft, update } = props;
  const { create, sheet } = useCreation(draft, update);
  return (
    <>
      <Text variant="title">{t("Suroviny", "Інгредієнти")}</Text>
      {Arr.map(draft.ingredients, (ingredient, index) => (
        <IngredientFields
          createNew={create(index)}
          draft={ingredient}
          extraUnits={rowExtraUnits({ draft, index })}
          fresh={draft.fresh}
          key={String(index)}
          onChange={rowUpdate(update, index)}
          onFinish={props.onFinish}
        />
      ))}
      <Button
        label={t("+ Další surovina", "+ Ще інгредієнт")}
        onPress={() => update(withNewRow)}
        variant="plain"
      />
      {sheet}
    </>
  );
}

/** The recipe detail shortcut edits the same draft, restricted to one row; edits autosave. */
export function IngredientEditor({
  selection,
  close,
}: {
  readonly selection: { readonly recipe: Recipe; readonly index: number };
  readonly close: () => void;
}) {
  const { recipe, index } = selection;
  const editor = useRecipeAutosave({ recipe, onClose: close });
  const { draft, update } = editor;
  const { create, sheet } = useCreation(draft, update);
  const line = draft.ingredients[index];
  if (line === undefined) return null;
  if (sheet !== null) return sheet;
  const onChange = rowUpdate(update, index);
  return (
    <Sheet
      title={t("Upravit surovinu", "Редагувати інгредієнт")}
      onClose={editor.close}
      accessory={<Taste draft={line} onChange={onChange} />}
    >
      <IngredientFields
        embedded
        draft={line}
        extraUnits={rowExtraUnits({ draft, index })}
        fresh={draft.fresh}
        onChange={onChange}
        onFinish={editor.finishField}
        createNew={create(index)}
      />
      <ErrorNote error={editor.error} />
    </Sheet>
  );
}
