import * as Arr from "effect/Array";
import * as Fn from "effect/Function";
import * as Option from "effect/Option";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { type ReactNode, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { unitDetail, unitLabel, unitNames } from "../../../../../packages/core/src/unit-catalog";
import { t } from "../../locale";

import { Button } from "../../ui/button";

import { Checkbox } from "../../ui/checkbox";
import { Field } from "../../ui/field";
import { Hero, Page, Pair } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Choice, Row, Section } from "../../ui/rows";
import { Menu } from "../../ui/select";
import { Text } from "../../ui/text";
import type { List, Recipe } from "../core";
import { ErrorNote } from "../error-note";
import { amountValue } from "../format";
import { param } from "../params";
import { useHousehold } from "../session/hooks";
import { quantityText, toTaste, unitChoices, unitFieldText } from "../units/units";
import { ItemPhoto } from "./item-photo";
import { ItemPhotoField } from "./item-photo-field";
import { changedNeeds } from "./kitchen";
import type { Photo } from "./photo";
import { updateBusyRows } from "./photo-choice";
import { existingItem } from "./photo-target";
import {
  clearItemPhoto,
  cookbookColumns,
  type Dish,
  dishes,
  emptyIngredient,
  type IngredientDraft,
  ingredientOptions,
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
import { useRecipeAutosave, useRecipeCreate } from "./use-recipe-editor";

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

function Ingredients({
  recipe,
  multiplier,
}: {
  readonly recipe: Recipe;
  readonly multiplier: number;
}) {
  const { list } = useHousehold();
  const quantity = quantityText((unit, amount) => unitLabel(list.units, unit, amount));
  return (
    <Section>
      {Arr.map(recipe.ingredients, (i) => (
        <Row
          end={
            i.toTaste === true
              ? toTaste()
              : quantity({ amount: i.amount === null ? null : i.amount * multiplier, unit: i.unit })
          }
          key={`${i.item}:${i.unit}`}
          start={<ItemPhoto item={i.item} id={list.itemPhotos.get(i.item) ?? ""} name={i.name} />}
          title={i.name}
        />
      ))}
    </Section>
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
      <Ingredients multiplier={1} recipe={dish} />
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
  readonly finishField: () => void;
  readonly onChange: (next: IngredientDraft, timing?: "blur") => void;
  readonly onPhoto: (name: string, photo: Photo) => void;
  readonly onSaved: () => void;
  readonly onBusy: (busy: boolean) => void;
}

/** The ingredient name with a compact photo tile; its choices open under the name. */
function IngredientName(props: {
  readonly draft: IngredientDraft;
  readonly disabled: boolean;
  readonly changes: RowChanges;
  readonly children: ReactNode;
}) {
  const { draft, changes } = props;
  const { list } = useHousehold();
  const item = existingItem({ item: draft.item, name: draft.name, catalog: list.catalog });
  const current = item === undefined ? "" : (list.itemPhotos.get(item) ?? "");
  return (
    <ItemPhotoField
      current={current}
      disabled={props.disabled}
      name={draft.name}
      onBusy={changes.onBusy}
      onPhoto={(photo) => changes.onPhoto(draft.name, photo)}
      onSaved={changes.onSaved}
      photo={draft.photo}
      target={{ kind: "draft", item: draft.item, name: draft.name }}
    >
      {props.children}
    </ItemPhotoField>
  );
}

/** Which menu is open under a row: the ingredient name or its unit. */
type MenuKind = "name" | "unit";

/** A searchable unit dropdown. Picking or adding a term closes it; new terms save with the recipe. */
function UnitField(props: {
  readonly draft: IngredientDraft;
  readonly open: boolean;
  readonly show: () => void;
  readonly close: () => void;
  readonly finishField: () => void;
  readonly onChange: (unit: string, timing?: "blur") => void;
}) {
  const { draft, open } = props;
  const { list } = useHousehold();
  const [query, setQuery] = useState("");
  const text = unitFieldText({
    editing: open,
    unit: draft.unit,
    label: (unit) => unitLabel(list.units, unit, amountValue(draft.amount)),
  });
  return (
    <View className="flex-1 basis-40 gap-1.5">
      <Field
        dropdown
        onBlur={props.finishField}
        keyboard="unit"
        label={t("Jednotka", "Одиниця")}
        onChangeText={(unit) => {
          setQuery(unit);
          props.show();
          props.onChange(unit, "blur");
        }}
        onFocus={() => {
          setQuery("");
          props.show();
        }}
        placeholder={t("Volitelná", "Необов’язково")}
        value={text}
      />
      {open && (
        <UnitMenu
          choose={(unit) => {
            props.onChange(unit);
            props.close();
          }}
          query={query}
        />
      )}
    </View>
  );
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

function IngredientFields({
  draft,
  changes,
  disabled,
  open,
  show,
  close,
}: {
  readonly open: MenuKind | undefined;
  readonly show: (menu: MenuKind) => void;
  readonly close: () => void;
  readonly draft: IngredientDraft;
  readonly changes: RowChanges;
  readonly disabled: boolean;
}) {
  const { onChange } = changes;
  return (
    <Section>
      <IngredientName changes={changes} disabled={disabled} draft={draft}>
        <Field
          accessory={
            <Checkbox
              checked={draft.toTaste}
              label={toTaste()}
              onChange={(checked) => {
                close();
                onChange({ ...draft, toTaste: checked });
              }}
            />
          }
          label={t("Surovina", "Інгредієнт")}
          onBlur={changes.finishField}
          onFocus={() => show("name")}
          onChangeText={(name) => {
            show("name");
            onChange(renamed({ name, item: undefined })(draft), "blur");
          }}
          placeholder={t("Vyhledat nebo přidat", "Знайти або додати")}
          value={draft.name}
        />
      </IngredientName>
      {open === "name" && (
        <IngredientChoices
          query={draft.name}
          choose={(name, item) => {
            onChange(renamed({ name, item })(draft));
            close();
          }}
        />
      )}
      {!draft.toTaste && (
        <Pair>
          <View className="flex-1 basis-28">
            <Field
              keyboard="decimal"
              label={t("Množství", "Кількість")}
              onFocus={close}
              onChangeText={(amount) => onChange({ ...draft, amount })}
              placeholder={t("Volitelné", "Необов’язково")}
              value={draft.amount}
            />
          </View>
          <UnitField
            close={close}
            draft={draft}
            finishField={changes.finishField}
            onChange={(unit, timing) => onChange({ ...draft, unit }, timing)}
            open={open === "unit"}
            show={() => show("unit")}
          />
        </Pair>
      )}
    </Section>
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
  readonly finishField: () => void;
  readonly onChange: (draft: RecipeDraft, timing?: "blur") => void;
  readonly onPhoto: (index: number, name: string, photo: Photo) => void;
  readonly onPhotoSaved: (index: number) => void;
  readonly busy: (index: number) => (busy: boolean) => void;
  readonly disabled: boolean;
}) {
  const { draft, active, activate } = props;
  const close = () => activate(undefined);
  return (
    <>
      <Text variant="title">{t("Suroviny", "Інгредієнти")}</Text>
      {Arr.map(draft.ingredients, (ingredient, index) => (
        <IngredientFields
          changes={changesForRow(props, index)}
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
          props.onChange(
            withIngredient({ index: draft.ingredients.length, next: emptyIngredient })(draft),
          );
        }}
        variant="plain"
      />
    </>
  );
}

function changesForRow(
  props: {
    readonly draft: RecipeDraft;
    readonly finishField: () => void;
    readonly onChange: (draft: RecipeDraft, timing?: "blur") => void;
    readonly onPhoto: (index: number, name: string, photo: Photo) => void;
    readonly onPhotoSaved: (index: number) => void;
    readonly busy: (index: number) => (busy: boolean) => void;
  },
  index: number,
): RowChanges {
  return {
    finishField: props.finishField,
    onChange: (next, timing) =>
      props.onChange(withIngredient({ index, next })(props.draft), timing),
    onPhoto: (name, photo) => props.onPhoto(index, name, photo),
    onSaved: () => props.onPhotoSaved(index),
    onBusy: props.busy(index),
  };
}

/** Which ingredient rows wait on a camera, picker or generator. Saving waits for none. */
function useBusyRows() {
  const [rows, setRows] = useState<ReadonlySet<number>>(new Set());
  const reporter = (index: number) => (busy: boolean) => setRows(updateBusyRows(index)(busy));
  return { busy: rows.size > 0, reporter };
}

interface RecipeFormProps {
  readonly draft: RecipeDraft;
  readonly picker: ReactNode;
  readonly error: string;
  readonly disabled: boolean;
  readonly busy: (index: number) => (busy: boolean) => void;
  readonly finishField: () => void;
  readonly onChange: (draft: RecipeDraft, timing?: "blur") => void;
  readonly onPhoto: (index: number, name: string, photo: Photo) => void;
  readonly onPhotoSaved: (index: number) => void;
}

function RecipeForm(props: RecipeFormProps) {
  const [active, activate] = useState<Active>();
  const { draft, onChange } = props;
  return (
    <>
      <Field
        label={t("Název jídla", "Назва страви")}
        onFocus={() => activate(undefined)}
        onChangeText={(name) => onChange({ ...draft, name })}
        placeholder={t("Např. Bramboráky", "Напр., Деруни")}
        value={draft.name}
      />
      {props.picker}
      <IngredientList
        finishField={props.finishField}
        activate={activate}
        active={active}
        busy={props.busy}
        disabled={props.disabled}
        draft={draft}
        onChange={onChange}
        onPhoto={props.onPhoto}
        onPhotoSaved={props.onPhotoSaved}
      />
      <ErrorNote error={props.error} />
    </>
  );
}

function CreateRecipeEditor() {
  const [draft, setDraft] = useState<RecipeDraft>(() => recipeDraft(undefined));
  const { save, error, pending, saving, picker } = useRecipeCreate({ draft });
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
      title={recipeTitle(undefined)}
    >
      <RecipeForm
        finishField={Fn.constVoid}
        busy={rows.reporter}
        disabled={saving}
        draft={draft}
        error={error}
        onChange={setDraft}
        onPhoto={(index, name, photo) => setDraft(withItemPhoto({ index, name, photo }))}
        onPhotoSaved={(index) => setDraft(clearItemPhoto(index))}
        picker={picker}
      />
    </Page>
  );
}

const ignoreBusy = () => Fn.constVoid;

function EditRecipeEditor({ recipe }: { readonly recipe: Recipe }) {
  const editor = useRecipeAutosave(recipe);
  return (
    <Page onBack={editor.close} title={recipeTitle(recipe)}>
      <RecipeForm
        finishField={editor.finishField}
        busy={ignoreBusy}
        disabled={false}
        draft={editor.draft}
        error={editor.error}
        onChange={editor.edit}
        onPhoto={editor.stagePhoto}
        onPhotoSaved={editor.clearPhoto}
        picker={editor.picker}
      />
    </Page>
  );
}

/** P3 edit (autosaved) and P8 create (explicit save). Amounts are optional. */
export function RecipeEditScreen() {
  const params = useLocalSearchParams<{ recipe?: string }>();
  const { list } = useHousehold();
  const id = param(params.recipe);
  if (id === "") return <CreateRecipeEditor key="" />;
  const recipe = Arr.findFirst(list.recipes, (r) => r.recipe === id);
  if (Option.isNone(recipe))
    return <Page onBack={router.back} title={t("Recept nenalezen", "Рецепт не знайдено")} />;
  return <EditRecipeEditor key={id} recipe={recipe.value} />;
}

export function MealsRedirect() {
  return <Redirect href="/plan" />;
}
