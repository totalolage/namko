import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fn from "effect/Function";
import { type ComponentRef, type Ref, useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { ingredientNamed } from "../../../../../packages/core/src/ingredient-lookup";
import { t } from "../../locale";
import { fork } from "../../runtime/request-intent";
import { Icon, RemoveMark } from "../../ui/art";
import { Button } from "../../ui/button";
import { Checkbox } from "../../ui/checkbox";
import { Field } from "../../ui/field";
import { Sheet } from "../../ui/sheet";
import { Text } from "../../ui/text";
import type { Recipe } from "../core";
import { useItemAliases } from "../enrichment/hooks";
import { ErrorNote } from "../error-note";
import { useHousehold } from "../session/hooks";
import { UnitField } from "../units/unit-field";
import { toTaste } from "../units/units";
import { ingredientSuggestions, nameSuggestions } from "./new-ingredient";
import { PhotoSurface } from "./photo-surface";
import {
  chosen,
  type IngredientDraft,
  nextFocusTarget,
  type RecipeDraft,
  removeCooldownMs,
  removeIngredientLabel,
  rowExtraUnits,
  rowQuery,
  searched,
  withNewRow,
  withoutRow,
  withRow,
} from "./plan";
import { type RecipeUpdate, useRecipeAutosave } from "./use-recipe-editor";

type Update = RecipeUpdate;
type RowChange = (edit: (line: IngredientDraft) => IngredientDraft, timing?: "blur") => void;
type PressableRef = ComponentRef<typeof Pressable>;

interface RowProps {
  readonly draft: IngredientDraft;
  readonly otherNames: readonly string[];
}

const otherRowNames = (ingredients: readonly IngredientDraft[], index: number) =>
  Arr.flatMap(ingredients, (line, at) => (at === index ? [] : [line.name]));

/**
 * The recipe's ingredient rows. Each row names a household item chosen from the search or a new
 * name typed directly; the editor never renames an existing item or changes its photo.
 */
export function IngredientList(props: {
  readonly draft: RecipeDraft;
  readonly update: Update;
  readonly onFinish?: (() => void) | undefined;
}) {
  const { draft, update } = props;
  const rows = useIngredientRows(draft.ingredients.length, update);
  return (
    <>
      <Text variant="title">{t("Suroviny", "Інгредієнти")}</Text>
      {Arr.map(draft.ingredients, (ingredient, index) => {
        const key = rows.keyAt(index);
        return (
          <IngredientFields
            draft={ingredient}
            extraUnits={rowExtraUnits({ draft, index })}
            key={key}
            onChange={rowUpdate(update, index)}
            onFinish={props.onFinish}
            onRemove={(restoreFocus) => rows.remove(index, restoreFocus)}
            otherNames={otherRowNames(draft.ingredients, index)}
            removeRef={rows.bind(key)}
          />
        );
      })}
      <Button
        buttonRef={rows.addButton}
        label={t("+ Další surovina", "+ Ще інгредієнт")}
        onPress={rows.add}
        variant="plain"
      />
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
  const line = draft.ingredients[index];
  if (line === undefined) return null;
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
        onChange={onChange}
        onFinish={editor.finishField}
        otherNames={otherRowNames(draft.ingredients, index)}
      />
      <ErrorNote error={editor.error} />
    </Sheet>
  );
}

function useIngredientRows(initialCount: number, update: Update) {
  const keys = useRowKeys(initialCount);
  const focus = useRowFocus();
  const canRemove = useRemoveGuard();
  useEffect(focus.flush);
  const add = () => {
    keys.add();
    update(withNewRow);
  };
  const remove = (index: number, restoreFocus: boolean) => {
    if (!canRemove()) return;
    if (restoreFocus) focus.move(keys.list, index);
    keys.remove(index);
    update(withoutRow(index));
  };
  const keyAt = (index: number) => keys.list[index] ?? String(index);
  return { keyAt, add, remove, bind: focus.bind, addButton: focus.addButton };
}

function useRowKeys(initialCount: number) {
  const next = useRef(initialCount);
  const [list, setList] = useState<readonly string[]>(() =>
    Arr.makeBy(initialCount, (index) => String(index)),
  );
  const add = () => {
    const key = String(next.current);
    next.current += 1;
    setList((prev) => [...prev, key]);
  };
  const remove = (index: number) => setList((prev) => Arr.remove(prev, index));
  return { list, add, remove };
}

function useRemoveGuard() {
  const cooling = useRef<boolean>(false);
  const stop = useRef<() => void>(Fn.constVoid);
  useEffect(() => () => stop.current(), []);
  return () => {
    if (cooling.current) return false;
    cooling.current = true;
    stop.current = fork(
      Effect.sleep(removeCooldownMs).pipe(
        Effect.andThen(
          Effect.sync(() => {
            cooling.current = false;
          }),
        ),
      ),
    );
    return true;
  };
}

function focusControl(
  next: string,
  addButton: PressableRef | null,
  buttons: ReadonlyMap<string, PressableRef>,
) {
  const node = next === "add" ? addButton : buttons.get(next);
  node?.focus();
}

function useRowFocus() {
  const buttons = useRef(new Map<string, PressableRef>());
  const addButton = useRef<PressableRef>(null);
  const target = useRef<string | undefined>(undefined);
  const bind = (key: string) => (node: PressableRef | null) => {
    if (node === null) buttons.current.delete(key);
    else buttons.current.set(key, node);
  };
  const move = (keys: readonly string[], index: number) => {
    target.current = nextFocusTarget({ keys, index });
  };
  const flush = () => {
    const next = target.current;
    if (next === undefined) return;
    target.current = undefined;
    focusControl(next, addButton.current, buttons.current);
  };
  return { bind, addButton, move, flush };
}

function useResolvedItem(draft: IngredientDraft): string | undefined {
  const { list } = useHousehold();
  const aliases = useItemAliases(list.catalog);
  return draft.item ?? ingredientNamed({ text: draft.name, aliases })(list.catalog) ?? undefined;
}

/** Read-only photo or illustration of the chosen or matching household item. */
function IngredientPreview({ draft }: Pick<RowProps, "draft">) {
  const { list } = useHousehold();
  const item = useResolvedItem(draft);
  const id = item === undefined ? "" : (list.itemPhotos.get(item) ?? "");
  return (
    <View
      testID="ingredient-preview"
      className="w-[30%] max-w-32 self-stretch overflow-hidden rounded-2xl"
    >
      <PreviewContent id={id} item={item} />
    </View>
  );
}

function PreviewContent({ id, item }: { readonly id: string; readonly item: string | undefined }) {
  if (item !== undefined)
    return (
      <PhotoSurface
        compact
        entity={{ kind: "ingredient", id: item }}
        variant="profile"
        id={id}
        photo={undefined}
      />
    );
  return (
    <View className="flex-1 items-center justify-center bg-soft">
      <Icon name="pot" size={28} />
    </View>
  );
}

function RemoveRowButton(props: {
  readonly name: string;
  readonly onRemove: (restoreFocus: boolean) => void;
  readonly buttonRef?: Ref<PressableRef> | undefined;
}) {
  const focused = useRef<boolean>(false);
  return (
    <Pressable
      ref={props.buttonRef}
      accessibilityLabel={removeIngredientLabel(props.name)}
      accessibilityRole="button"
      className="h-12 w-11 shrink-0 items-center justify-center rounded-xl active:bg-mild"
      onBlur={() => {
        focused.current = false;
      }}
      onFocus={() => {
        focused.current = true;
      }}
      onPress={() => props.onRemove(focused.current)}
    >
      <RemoveMark />
    </Pressable>
  );
}

function IngredientFields(
  props: RowProps & {
    readonly embedded?: boolean;
    readonly extraUnits?: readonly string[] | undefined;
    readonly onChange: RowChange;
    /** A typed name or unit finished: autosave may check it now. */
    readonly onFinish?: (() => void) | undefined;
    readonly onRemove?: ((restoreFocus: boolean) => void) | undefined;
    readonly removeRef?: Ref<PressableRef> | undefined;
  },
) {
  const { draft, onChange } = props;
  return (
    <View className="flex-row gap-3">
      <IngredientPreview draft={draft} />
      <View className="min-w-0 flex-1 gap-1.5">
        <IngredientNameRow
          draft={draft}
          onChange={onChange}
          onFinish={props.onFinish}
          onRemove={props.onRemove}
          otherNames={props.otherNames}
          removeRef={props.removeRef}
        />
        <View className="flex-row flex-wrap items-end gap-x-3 gap-y-1">
          {!draft.toTaste && (
            <IngredientAmountFields
              draft={draft}
              extraUnits={props.extraUnits}
              onChange={onChange}
              onFinish={props.onFinish}
            />
          )}
          {props.embedded !== true && <Taste draft={draft} onChange={onChange} />}
        </View>
      </View>
    </View>
  );
}

function IngredientNameRow(props: {
  readonly draft: IngredientDraft;
  readonly otherNames: readonly string[];
  readonly onChange: RowChange;
  readonly onFinish?: (() => void) | undefined;
  readonly onRemove?: ((restoreFocus: boolean) => void) | undefined;
  readonly removeRef?: Ref<PressableRef> | undefined;
}) {
  const { draft, onChange } = props;
  const { list } = useHousehold();
  const aliases = useItemAliases(list.catalog);
  return (
    <View className="flex-row items-end gap-1">
      <Field
        dropdown
        label={t("Surovina", "Інгредієнт")}
        onBlur={props.onFinish}
        onChangeText={(name) => onChange(searched(name), "blur")}
        placeholder={t("Vyhledat nebo přidat", "Знайти або додати")}
        suggestions={() =>
          nameSuggestions({
            matches: ingredientSuggestions({
              query: rowQuery(draft),
              catalog: list.catalog,
              draftNames: props.otherNames,
              aliases,
            }),
            choose: (match) => onChange(chosen(match)),
          })
        }
        value={draft.name}
      />
      {props.onRemove !== undefined && (
        <RemoveRowButton buttonRef={props.removeRef} name={draft.name} onRemove={props.onRemove} />
      )}
    </View>
  );
}

function IngredientAmountFields(props: {
  readonly draft: IngredientDraft;
  readonly extraUnits?: readonly string[] | undefined;
  readonly onChange: RowChange;
  readonly onFinish?: (() => void) | undefined;
}) {
  const { draft, onChange } = props;
  const item = useResolvedItem(draft);
  return (
    <View className="min-w-0 grow shrink basis-52 flex-row gap-2">
      <Field
        keyboard="decimal"
        label={t("Množství", "Кількість")}
        onChangeText={(amount) => onChange((line) => ({ ...line, amount }))}
        value={draft.amount}
      />
      <UnitField
        extraUnits={props.extraUnits}
        item={item}
        placeholder=""
        amount={draft.amount}
        onBlur={props.onFinish}
        onChange={(unit, timing) => onChange((line) => ({ ...line, unit }), timing)}
        unit={draft.unit}
      />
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
