import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { router, useLocalSearchParams } from "expo-router";
import { type ReactNode, useState } from "react";
import { View } from "react-native";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { Field } from "../../ui/field";
import { Hero, Page, Pair } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Choice, Row, Section } from "../../ui/rows";
import { Text } from "../../ui/text";
import type { Batch, Recipe } from "../core";
import { ErrorNote } from "../error-note";
import { formatQuantity } from "../format";
import { freshId } from "../ids";
import { param } from "../params";
import { useHousehold, useSend } from "../session/hooks";
import { ItemPhoto } from "./item-photo";
import { ItemPhotoField } from "./item-photo-field";
import { changedNeeds } from "./kitchen";
import type { Photo } from "./photo";
import {
  type Dish,
  dishes,
  emptyIngredient,
  formatMultiplier,
  type IngredientDraft,
  ingredientOptions,
  multipliers,
  type RecipeDraft,
  recipeDraft,
  recipeTitle,
  renamed,
  scaleIntent,
  selectIntent,
  withIngredient,
  withItemPhoto,
} from "./plan";
import { RecipePhoto } from "./recipe-photo";
import { useRecipeEditor } from "./use-recipe-editor";

const openRecipe = (recipe: Pick<Recipe, "recipe">) =>
  router.push({ pathname: "/recipe", params: { recipe: recipe.recipe } });

function DishChoice({ dish }: { readonly dish: Dish }) {
  const send = useSend();
  const selected = dish.batches.length > 0;
  return (
    <Pair>
      <View className="grow basis-44">
        <Choice
          detail={
            selected
              ? `${t("Vybráno", "Вибрано")} · ${Arr.join(
                  Arr.map(dish.batches, (b) => formatMultiplier(b.multiplier)),
                  " + ",
                )}`
              : ""
          }
          onPress={() => openRecipe(dish.recipe)}
          selected={selected}
          title={dish.recipe.name}
        />
      </View>
      <Button
        accessibilityLabel={t(`Vybrat ${dish.recipe.name}`, `Вибрати ${dish.recipe.name}`)}
        label={t("+ Vybrat", "+ Вибрати")}
        onPress={() => send(selectIntent(freshId)(dish.recipe))}
        size="fit"
        variant="plain"
      />
    </Pair>
  );
}

/** P0 empty collection and P1 recipes. A tap on + adds a usual batch at 1×, undated. */
export function PlanScreen() {
  const { list } = useHousehold();
  const [query, setQuery] = useState("");
  const shown = dishes({ recipes: list.recipes, plan: list.plan, query });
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
        <Button
          label={t(`Vybraná jídla (${list.plan.length})`, `Вибрані страви (${list.plan.length})`)}
          onPress={() => router.push("/meals")}
        />
      }
      title={t("Co nakoupíme?", "Що купимо?")}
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
      <Field
        label={t("Hledat recept", "Шукати рецепт")}
        onChangeText={setQuery}
        placeholder={t("Název jídla", "Назва страви")}
        value={query}
      />
      <Button
        label={t("+ Nový recept", "+ Новий рецепт")}
        onPress={() => router.push("/recipe-edit")}
        size="fit"
        variant="link"
      />
      <Section>
        {Arr.map(shown, (dish) => (
          <DishChoice dish={dish} key={dish.recipe.recipe} />
        ))}
      </Section>
    </Page>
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
  return (
    <Section>
      {Arr.map(recipe.ingredients, (i) => (
        <Row
          end={formatQuantity({
            amount: i.amount === null ? null : i.amount * multiplier,
            unit: i.unit,
          })}
          key={`${i.item}:${i.unit}`}
          start={<ItemPhoto id={list.itemPhotos.get(i.item) ?? ""} name={i.name} />}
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
  const send = useSend();
  const recipe = Arr.findFirst(list.recipes, (r) => r.recipe === param(params.recipe));
  if (Option.isNone(recipe))
    return <Page onBack={router.back} title={t("Recept nenalezen", "Рецепт не знайдено")} />;
  const dish = recipe.value;
  return (
    <Page
      footer={
        <>
          <Button
            label={t("Přidat na příští nákup", "Додати до наступної покупки")}
            onPress={() => send(selectIntent(freshId)(dish))}
          />
          <Button
            label={t("Upravit", "Редагувати")}
            onPress={() =>
              router.push({ pathname: "/recipe-edit", params: { recipe: dish.recipe } })
            }
            variant="plain"
          />
        </>
      }
      onBack={router.back}
      title={dish.name}
    >
      {dish.photo !== "" && <RecipePhoto key={dish.photo} id={dish.photo} />}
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
  readonly onChange: (next: IngredientDraft) => void;
  readonly onPhoto: (name: string, photo: Photo) => void;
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
  const current = draft.item === undefined ? "" : (list.itemPhotos.get(draft.item) ?? "");
  return (
    <ItemPhotoField
      current={current}
      disabled={props.disabled}
      name={draft.name}
      onBusy={changes.onBusy}
      onPhoto={(photo) => changes.onPhoto(draft.name, photo)}
      photo={draft.photo}
    >
      {props.children}
    </ItemPhotoField>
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
  readonly open: boolean;
  readonly show: () => void;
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
          label={t("Surovina", "Інгредієнт")}
          onFocus={show}
          onChangeText={(name) => {
            show();
            onChange(renamed({ name, item: undefined })(draft));
          }}
          placeholder={t("Vyhledat nebo přidat", "Знайти або додати")}
          value={draft.name}
        />
      </IngredientName>
      {open && (
        <IngredientChoices
          query={draft.name}
          choose={(name, item) => {
            onChange(renamed({ name, item })(draft));
            close();
          }}
        />
      )}
      <Pair>
        <Field
          keyboard="decimal"
          label={t("Množství", "Кількість")}
          onFocus={close}
          onChangeText={(amount) => onChange({ ...draft, amount })}
          placeholder={t("Volitelné", "Необов’язково")}
          value={draft.amount}
        />
        <Field
          label={t("Jednotka", "Одиниця")}
          onFocus={close}
          onChangeText={(unit) => onChange({ ...draft, unit })}
          placeholder={t("Volitelná", "Необов’язково")}
          value={draft.unit}
        />
      </Pair>
    </Section>
  );
}

function IngredientList(props: {
  readonly active: number | undefined;
  readonly activate: (index: number | undefined) => void;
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
        <IngredientFields
          changes={{
            onChange: update(index),
            onPhoto: (name, photo) => props.onPhoto(index, name, photo),
            onBusy: props.busy(index),
          }}
          close={close}
          disabled={props.disabled}
          draft={ingredient}
          key={String(index)}
          open={active === index}
          show={() => activate(index)}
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
  const [reporters] = useState(() => new Map<number, (busy: boolean) => void>());
  const reporter = (index: number) => {
    const known = reporters.get(index);
    if (known !== undefined) return known;
    const report = (busy: boolean) =>
      setRows((old) => {
        if (old.has(index) === busy) return old;
        const next = new Set(old);
        if (busy) next.add(index);
        else next.delete(index);
        return next;
      });
    reporters.set(index, report);
    return report;
  };
  return { busy: rows.size > 0, reporter };
}

function Editor({ recipe }: { readonly recipe: Recipe | undefined }) {
  const [active, activate] = useState<number>();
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

function BatchRow({ batch }: { readonly batch: Batch }) {
  const send = useSend();
  return (
    <Section>
      <Text variant="strong">{`${batch.name} · ${formatMultiplier(batch.multiplier)}`}</Text>
      <Pair>
        {Arr.map(multipliers, (m) => (
          <Button
            key={String(m)}
            label={formatMultiplier(m)}
            onPress={() => send(scaleIntent(m)(batch))}
            size="fit"
            variant={m === batch.multiplier ? "go" : "plain"}
          />
        ))}
        <Button
          label={t("Odebrat", "Прибрати")}
          onPress={() => send(scaleIntent(0)(batch))}
          size="fit"
          variant="mild"
        />
      </Pair>
    </Section>
  );
}

/** P4: change a batch multiplier or remove a selection. */
export function MealsScreen() {
  const { list } = useHousehold();
  return (
    <Page
      footer={
        <Button
          disabled={list.plan.length === 0}
          label={t("Zkontrolovat kuchyni", "Перевірити кухню")}
          onPress={() => router.push("/kitchen")}
        />
      }
      onBack={router.back}
      title={t("Příští jídla", "Наступні страви")}
    >
      {list.plan.length === 0 && (
        <Text>{t("Zatím jste nevybrali žádné jídlo.", "Ви ще не вибрали жодної страви.")}</Text>
      )}
      {Arr.map(list.plan, (batch) => (
        <BatchRow batch={batch} key={batch.batch} />
      ))}
    </Page>
  );
}
