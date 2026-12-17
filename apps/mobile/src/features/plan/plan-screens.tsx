import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { unitDetail, unitLabel, unitNames } from "../../../../../packages/core/src/unit-catalog";
import { t } from "../../locale";

import { Button } from "../../ui/button";

import { Checkbox } from "../../ui/checkbox";
import { Field } from "../../ui/field";
import { Hero, Page, Pair } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Choice } from "../../ui/rows";
import { Menu } from "../../ui/select";
import { Sheet } from "../../ui/sheet";
import { Text } from "../../ui/text";
import type { List, Recipe } from "../core";
import { ErrorNote } from "../error-note";
import { amountValue } from "../format";
import { param } from "../params";
import { useHousehold, useSend } from "../session/hooks";
import { ActionRow } from "../shopping/shopping-row";
import { quantityText, toTaste, unitChoices, unitFieldText } from "../units/units";
import { ItemPhoto } from "./item-photo";
import { ItemPhotoTile } from "./item-photo-field";
import { changedNeeds } from "./kitchen";
import type { Photo } from "./photo";
import { photoBusy, photoSheetOpen, updateBusyRows } from "./photo-choice";
import type { PhotoChoice } from "./photo-controller";
import { ChoicePanel } from "./photo-field";
import { choiceTitle, itemPhotoLabels, tileLabel } from "./photo-labels";
import {
  changeIngredients,
  cookbookColumns,
  type Dish,
  dishes,
  emptyIngredient,
  type IngredientDraft,
  ingredientDraft,
  ingredientOptions,
  ingredientRows,
  type RecipeDraft,
  recipeDraft,
  recipeTitle,
  renamed,
  withIngredient,
  withItemPhoto,
} from "./plan";
import { PlanControls } from "./plan-controls";
import { QuickPhoto } from "./quick-photo";
import { RecipeCard } from "./recipe-card";
import { useItemPhotoChoice } from "./use-item-photo-choice";
import { useRecipeEditor, useRecipeSave } from "./use-recipe-editor";

function Cookbook({ shown }: { readonly shown: readonly Dish[] }) {
  const [width, setWidth] = useState(0);
  const { fontScale } = useWindowDimensions();
  const columns = cookbookColumns({ width, fontScale });
  return (
    <View
      className="flex-row flex-wrap -mx-1"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {Arr.map(shown, (dish) => (
        <View key={dish.recipe.recipe} className="p-1" style={{ width: `${100 / columns}%` }}>
          <RecipeCard dish={dish} />
        </View>
      ))}
    </View>
  );
}

/** P0 empty collection and P1 recipes. A tap on + adds a usual batch at 1×, undated. */
export function PlanScreen() {
  const { list } = useHousehold();
  const count = new Set(Arr.map(list.plan, (b) => b.recipe)).size;
  const review = changedNeeds(list.kitchen).length;
  if (list.recipes.length === 0)
    return (
      <Page
        footer={
          <Button
            label={t("Přidat recept", "Додати рецепт")}
            onPress={() => router.push("/recipe-edit")}
          />
        }
        title={t("Vaše recepty", "Ваші рецепти")}
      >
        <Hero symbol="pot" />
        <Text>
          {t(
            "Přidejte jídlo tak, jak ho běžně vaříte. Stačí název a suroviny.",
            "Додайте страву так, як зазвичай її готуєте. Достатньо назви та інгредієнтів.",
          )}
        </Text>
      </Page>
    );
  return (
    <Page
      footer={
        <View className="flex-row flex-wrap items-center gap-3">
          <Text variant="strong">{t(`V plánu: ${count}`, `У плані: ${count}`)}</Text>
          <View className="grow basis-52">
            <Button
              disabled={count === 0}
              label={t("Zkontrolovat kuchyni", "Перевірити кухню")}
              onPress={() => router.push("/kitchen")}
            />
          </View>
        </View>
      }
      action={
        <Button
          label={t("+ Nový recept", "+ Новий рецепт")}
          onPress={() => router.push("/recipe-edit")}
          size="fit"
          variant="plain"
        />
      }
      title={t("Co uvaříme?", "Що приготуємо?")}
    >
      {review > 0 && (
        <Note
          body={t("Plán se změnil po kontrole kuchyně.", "План змінився після перевірки кухні.")}
          title={t("Zkontrolujte množství", "Перевірте кількість")}
          tone="warn"
        >
          <Button
            label={t("Zkontrolovat", "Перевірити")}
            onPress={() => router.push("/review")}
            size="fit"
            variant="link"
          />
        </Note>
      )}
      <RecipeList list={list} count={count} />
    </Page>
  );
}

function RecipeList({ list, count }: { readonly list: List; readonly count: number }) {
  const [query, setQuery] = useState("");
  const [plannedOnly, setPlannedOnly] = useState(false);

  const shown = dishes({ recipes: list.recipes, plan: list.plan, query, plannedOnly });
  return (
    <>
      <Field
        label={t("Hledat recept", "Шукати рецепт")}
        onChangeText={setQuery}
        placeholder={t("Název jídla", "Назва страви")}
        value={query}
      />
      <Pair>
        <Button
          size="fit"
          selected={plannedOnly === false}
          variant={plannedOnly === true ? "plain" : "go"}
          label={t("Všechny recepty", "Усі рецепти")}
          onPress={() => setPlannedOnly(false)}
        />
        <Button
          size="fit"
          selected={plannedOnly === true}
          variant={plannedOnly === true ? "go" : "plain"}
          label={t(`V plánu (${count})`, `У плані (${count})`)}
          onPress={() => {
            setQuery("");
            setPlannedOnly(true);
          }}
        />
      </Pair>
      {shown.length === 0 && (
        <Text>
          {plannedOnly === true && query === ""
            ? t("Zatím jste nevybrali žádné jídlo.", "Ви ще не вибрали жодної страви.")
            : t("Žádný recept neodpovídá hledání.", "Рецептів не знайдено.")}
        </Text>
      )}
      <Cookbook shown={shown} />
    </>
  );
}

interface Selection {
  readonly recipe: Recipe;
  readonly index: number;
  readonly initial: IngredientDraft;
}

function IngredientRow({
  recipe,
  row,
  select,
  list,
}: {
  readonly recipe: Recipe;
  readonly select: (selection: Selection) => void;
  readonly row: ReturnType<typeof ingredientRows>[number];
  readonly list: List;
}) {
  const { line: i, index, last } = row;
  const send = useSend();
  const edit = () => select({ recipe, index, initial: ingredientDraft(i) });
  const amount = ingredientAmount(list)(i);
  return (
    <ActionRow
      index={index}
      last={last}
      name={i.name}
      amount={amount}
      leading={
        <ItemPhoto
          onPress={edit}
          item={i.item}
          id={list.itemPhotos.get(i.item) ?? ""}
          name={i.name}
        />
      }
      onEdit={edit}
      onDelete={() => send(changeIngredients({ from: index })(recipe))}
      onMove={(to) => send(changeIngredients({ from: index, to })(recipe))}
    >
      <View className="min-h-16 flex-row items-center gap-3 py-3">
        <View className="flex-1">
          <Text variant="strong">{i.name}</Text>
        </View>
        <Text variant="amount">{amount}</Text>
      </View>
    </ActionRow>
  );
}

function ingredientAmount(list: List) {
  const quantity = quantityText((unit, amount) => unitLabel(list.units, unit, amount));
  return (line: Recipe["ingredients"][number]) =>
    line.toTaste === true ? toTaste() : quantity(line);
}

function Ingredients({ recipe }: { readonly recipe: Recipe }) {
  const { list } = useHousehold();
  const [selected, select] = useState<Selection>();
  return (
    <View>
      {Arr.map(ingredientRows(recipe), (row) => (
        <IngredientRow select={select} key={row.key} recipe={recipe} row={row} list={list} />
      ))}
      {selected && <IngredientEditor selection={selected} close={() => select(undefined)} />}
    </View>
  );
}

/** P2: a dish's ingredients. Edit it or add it to the next shop. */
export function RecipeScreen() {
  const params = useLocalSearchParams<{ recipe?: string }>();
  const { list } = useHousehold();

  const recipe = Arr.findFirst(list.recipes, (r) => r.recipe === param(params.recipe));
  if (Option.isNone(recipe))
    return <Page onBack={router.back} title={t("Recept nenalezen", "Рецепт не знайдено")} />;
  const dish = recipe.value;
  return (
    <Page
      reorderable
      footer={
        <PlanControls
          detail
          recipe={dish}
          batches={Arr.filter(list.plan, (b) => b.recipe === dish.recipe)}
        />
      }
      onBack={router.back}
      onEdit={() => router.push({ pathname: "/recipe-edit", params: { recipe: dish.recipe } })}
      title={dish.name}
    >
      <View testID="recipe-hero" className="w-full">
        <QuickPhoto
          className="h-48 w-full rounded-2xl overflow-hidden"
          id={dish.photo}
          target={{ recipe: dish }}
        />
      </View>
      <Ingredients recipe={dish} />
    </Page>
  );
}

function IngredientChoices(props: {
  readonly query: string;
  readonly choose: (name: string, item?: string) => void;
}) {
  const { list } = useHousehold();
  const { choices, create } = ingredientOptions(props.query)(list.catalog);
  return (
    <>
      {Arr.map(choices, ({ item, name }) => (
        <Choice key={item} title={name} onPress={() => props.choose(name, item)} />
      ))}
      {create !== undefined && (
        <Button
          label={t(`+ Přidat „${create}“`, `+ Додати «${create}»`)}
          variant="plain"
          onPress={() => props.choose(create)}
        />
      )}
    </>
  );
}

/** Row edits. `photo` applies a chosen photo only while the row keeps the name it was for. */
interface RowChanges {
  readonly onChange: (next: IngredientDraft) => void;
  readonly onPhoto: (name: string, photo: Photo) => void;
  readonly onBusy: (busy: boolean) => void;
}

function useIngredientPhoto(line: IngredientDraft) {
  const { list } = useHousehold();
  return line.item === undefined ? "" : (list.itemPhotos.get(line.item) ?? "");
}

/** Which menu is open under a row: the ingredient name or its unit. */
type MenuKind = "name" | "unit";

/** A searchable unit dropdown. Picking or adding a term closes it; new terms save with the recipe. */
interface UnitFieldProps {
  readonly draft: IngredientDraft;
  readonly open: boolean;
  readonly show: () => void;
  readonly close: () => void;
  readonly onChange: (unit: string) => void;
}

function useUnitInput(props: UnitFieldProps) {
  const { draft, open } = props;
  const { list } = useHousehold();
  const [query, setQuery] = useState("");
  const text = unitFieldText({
    editing: open,
    unit: draft.unit,
    label: (unit) => unitLabel(list.units, unit, amountValue(draft.amount)),
  });
  const field = (
    <Field
      dropdown
      labelPosition="border"
      keyboard="unit"
      label={t("Jednotka", "Одиниця")}
      onChangeText={(unit) => {
        setQuery(unit);
        props.show();
        props.onChange(unit);
      }}
      onFocus={() => {
        setQuery("");
        props.show();
      }}
      placeholder={t("Volitelná", "Необов’язково")}
      value={text}
    />
  );
  const menu = props.open ? (
    <UnitMenu
      query={query}
      choose={(unit) => {
        props.onChange(unit);
        props.close();
      }}
    />
  ) : null;
  return { field, menu };
}

function UnitMenu(props: { readonly query: string; readonly choose: (unit: string) => void }) {
  const { list } = useHousehold();
  const choices = unitChoices(unitNames(list.units))(props.query);
  return (
    <Menu
      options={Arr.map(choices, (choice) => ({
        ...choice,
        detail: unitDetail(list.units, choice.unit),
        onPress: () => props.choose(choice.unit),
      }))}
    />
  );
}

interface IngredientMenu {
  readonly open: MenuKind | undefined;
  readonly show: (menu: MenuKind) => void;
  readonly close: () => void;
}

function TasteCheckbox({
  line,
  change,
  close,
}: {
  readonly line: IngredientDraft;
  readonly change: (line: IngredientDraft) => void;
  readonly close: () => void;
}) {
  return (
    <Checkbox
      label={toTaste()}
      checked={line.toTaste}
      onChange={(checked) => {
        close();
        change({ ...line, toTaste: checked });
      }}
    />
  );
}

function InlineIngredient({
  draft,
  changes,
  disabled,
  ...menu
}: IngredientMenu & {
  readonly draft: IngredientDraft;
  readonly changes: RowChanges;
  readonly disabled: boolean;
}) {
  const choice = useItemPhotoChoice({
    name: draft.name,
    onBusy: changes.onBusy,
    onPhoto: (photo) => changes.onPhoto(draft.name, photo),
  });
  return (
    <View className="gap-2 border-b border-outline pb-4">
      <IngredientFields
        {...menu}
        line={draft}
        change={changes.onChange}
        choice={choice}
        pending={disabled}
        embedded={false}
      />
    </View>
  );
}

interface IngredientControls {
  readonly line: IngredientDraft;
  readonly change: (line: IngredientDraft) => void;
  readonly choice: PhotoChoice;
  readonly pending: boolean;
}

function IngredientFields({
  line,
  change,
  choice,
  pending,
  embedded,
  open: menu,
  show,
  close: dismiss,
}: IngredientControls & IngredientMenu & { readonly embedded: boolean }) {
  const current = useIngredientPhoto(line);
  const unitInput = useUnitInput({
    draft: line,
    open: menu === "unit",
    show: () => show("unit"),
    close: dismiss,
    onChange: (unit) => change({ ...line, unit }),
  });
  return (
    <>
      <ItemPhotoTile
        large
        embedded={embedded}
        current={current}
        choice={choice}
        name={line.name}
        photo={line.photo}
        disabled={pending}
      >
        <View className="gap-1.5">
          <Field
            labelPosition={embedded ? "hidden" : "border"}
            label={t("Surovina", "Інгредієнт")}
            value={line.name}
            placeholder={t("Vyhledat nebo přidat", "Знайти або додати")}
            onFocus={() => show("name")}
            onChangeText={(name) => {
              show("name");
              change(renamed({ name, item: undefined })(line));
            }}
          />
          <View className="flex-row flex-wrap items-end gap-x-3 gap-y-1">
            {!line.toTaste && (
              <View className="min-w-0 grow shrink basis-52 flex-row gap-2">
                <Field
                  label={t("Množství", "Кількість")}
                  labelPosition="border"
                  keyboard="decimal"
                  value={line.amount}
                  onFocus={dismiss}
                  onChangeText={(amount) => change({ ...line, amount })}
                />
                {unitInput.field}
              </View>
            )}
            {!embedded && <TasteCheckbox line={line} change={change} close={dismiss} />}
          </View>
        </View>
      </ItemPhotoTile>
      {menu === "name" && (
        <IngredientChoices
          query={line.name}
          choose={(name, item) => {
            change(renamed({ name, item })(line));
            dismiss();
          }}
        />
      )}
      {unitInput.menu}
    </>
  );
}

function useIngredientEdit({ recipe, index, initial }: Selection, close: () => void) {
  const [line, change] = useState(initial);
  const { save, pending, error } = useRecipeSave(close);
  const choice = useItemPhotoChoice({
    name: line.name,
    onPhoto: (photo) =>
      change((latest) => (latest.name === line.name ? { ...latest, photo } : latest)),
  });
  const submit = () =>
    save({
      recipe,
      draft: withIngredient({ index, next: line })(recipeDraft(recipe)),
      photo: undefined,
    });
  return { line, change, choice, pending, error, submit };
}

function IngredientEditor({
  selection,
  close,
}: {
  readonly selection: Selection;
  readonly close: () => void;
}) {
  const editor = useIngredientEdit(selection, close);
  const { choice, line, change, pending } = editor;
  const [menu, show] = useState<MenuKind>();
  const dismiss = () => show(undefined);
  const title = useIngredientTitle(line, choice);
  if (photoSheetOpen(choice.step))
    return (
      <Sheet title={title} onClose={close} onBack={choice.close}>
        <ChoicePanel choice={choice} disabled={pending} />
      </Sheet>
    );
  return (
    <Sheet
      title={title}
      onClose={close}
      accessory={<TasteCheckbox line={line} change={change} close={dismiss} />}
    >
      <IngredientForm {...editor} open={menu} show={show} close={dismiss} />
    </Sheet>
  );
}

function useIngredientTitle(line: IngredientDraft, choice: PhotoChoice) {
  const current = useIngredientPhoto(line);
  if (!photoSheetOpen(choice.step)) return t("Upravit surovinu", "Редагувати інгредієнт");
  const title = tileLabel({
    labels: itemPhotoLabels(line.name),
    hasPhoto: line.photo !== undefined || current !== "",
  });
  return choiceTitle({ step: choice.step, title });
}

function IngredientForm({
  error,
  submit,
  ...controls
}: IngredientControls & IngredientMenu & { readonly error: string; readonly submit: () => void }) {
  const { pending, choice, line } = controls;
  return (
    <>
      <IngredientFields embedded {...controls} />
      <ErrorNote error={error} />
      <Button
        label={t("Uložit", "Зберегти")}
        disabled={pending || photoBusy(choice.step) || Str.trim(line.name) === ""}
        onPress={submit}
      />
    </>
  );
}

/** The row and menu open in the editor, if any. */
interface Active {
  readonly index: number;
  readonly menu: MenuKind;
}

function IngredientList(props: {
  readonly active: Active | undefined;
  readonly activate: (active: Active | undefined) => void;
  readonly draft: RecipeDraft;
  readonly onChange: (draft: RecipeDraft) => void;
  readonly onPhoto: (index: number, name: string, photo: Photo) => void;
  readonly busy: (index: number) => (busy: boolean) => void;
  readonly disabled: boolean;
}) {
  const { draft, onChange, active, activate } = props;
  const close = () => activate(undefined);
  const update = (index: number) => (next: IngredientDraft) =>
    onChange(withIngredient({ index, next })(draft));
  return (
    <>
      <Text variant="title">{t("Suroviny", "Інгредієнти")}</Text>
      {Arr.map(draft.ingredients, (ingredient, index) => (
        <InlineIngredient
          changes={{
            onChange: update(index),
            onPhoto: (name, photo) => props.onPhoto(index, name, photo),
            onBusy: props.busy(index),
          }}
          close={close}
          disabled={props.disabled}
          draft={ingredient}
          key={String(index)}
          open={active?.index === index ? active.menu : undefined}
          show={(menu) => activate({ index, menu })}
        />
      ))}
      <Button
        label={t("+ Další surovina", "+ Ще інгредієнт")}
        onPress={() => {
          close();
          update(draft.ingredients.length)(emptyIngredient);
        }}
        variant="plain"
      />
    </>
  );
}

/** Which ingredient rows wait on a camera, picker or generator. Saving waits for none. */
function useBusyRows() {
  const [rows, setRows] = useState<ReadonlySet<number>>(new Set());
  const reporter = (index: number) => (busy: boolean) => setRows(updateBusyRows(index)(busy));
  return { busy: rows.size > 0, reporter };
}

function Editor({ recipe }: { readonly recipe: Recipe | undefined }) {
  const [active, activate] = useState<Active>();
  const [draft, setDraft] = useState<RecipeDraft>(() => recipeDraft(recipe));
  const { save, error, pending, saving, picker } = useRecipeEditor({ recipe, draft });
  const rows = useBusyRows();
  return (
    <Page
      footer={
        <Button
          disabled={rows.busy ? true : pending}
          label={t("Uložit recept", "Зберегти рецепт")}
          onPress={save}
        />
      }
      onBack={router.back}
      title={recipeTitle(recipe)}
    >
      <Field
        label={t("Název jídla", "Назва страви")}
        onFocus={() => activate(undefined)}
        onChangeText={(name) => setDraft({ ...draft, name })}
        placeholder={t("Např. Bramboráky", "Напр., Деруни")}
        value={draft.name}
      />
      {picker}
      <IngredientList
        activate={activate}
        active={active}
        busy={rows.reporter}
        disabled={saving}
        draft={draft}
        onChange={setDraft}
        onPhoto={(index, name, photo) => setDraft(withItemPhoto({ index, name, photo }))}
      />
      <ErrorNote error={error} />
    </Page>
  );
}

/** P3 edit and P8 create. Amounts are optional. Changes save locally. */
export function RecipeEditScreen() {
  const params = useLocalSearchParams<{ recipe?: string }>();
  const { list } = useHousehold();
  const recipe = Arr.findFirst(list.recipes, (r) => r.recipe === param(params.recipe));
  return <Editor key={param(params.recipe)} recipe={Option.getOrUndefined(recipe)} />;
}

export function MealsRedirect() {
  return <Redirect href="/plan" />;
}
