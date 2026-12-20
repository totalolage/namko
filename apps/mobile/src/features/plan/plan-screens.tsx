import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { Redirect, router, useLocalSearchParams, usePreventRemove } from "expo-router";
import { useState } from "react";
import { Platform, StyleSheet, useWindowDimensions, View } from "react-native";
import Animated from "react-native-reanimated";
import { unitLabel } from "../../../../../packages/core/src/unit-catalog";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { Field } from "../../ui/field";
import { EmptyState, Page, Pair } from "../../ui/layout";
import { pageMetrics } from "../../ui/navigation";
import { Note } from "../../ui/note";
import { Text } from "../../ui/text";
import { useReducedMotion } from "../../ui/use-reduced-motion";
import type { List, Recipe } from "../core";
import { useLocalizedName } from "../enrichment/hooks";
import { ErrorNote } from "../error-note";
import { param } from "../params";
import { useHousehold, useSend } from "../session/hooks";
import { ActionRow } from "../shopping/shopping-row";
import { quantityText, toTaste } from "../units/units";
import { IngredientEditor, IngredientList } from "./ingredient-fields";
import { ItemPhoto } from "./item-photo";
import { changedNeeds } from "./kitchen";
import { PantryItemSheet } from "./new-ingredient-sheet";
import { TextureBackdrop } from "./photo-surface";
import {
  changeIngredients,
  cookbookColumns,
  type Dish,
  dishes,
  ingredientRows,
  type RecipeDraft,
  recipeDraft,
  recipeTitle,
} from "./plan";
import { PlanControls } from "./plan-controls";
import { QuickPhoto, ResolvedQuickPhoto } from "./quick-photo";
import { RecipeCard } from "./recipe-card";
import { heroFrames } from "./shared-photo";
import {
  flights,
  launchFlight,
  useFlightEndpoint,
  useFlightFade,
  useFlightHidden,
  useIngredientsEntrance,
} from "./shared-photo-flight";
import { useRecipeAutosave, useRecipeCreate } from "./use-recipe-editor";

function Cookbook({ shown }: { readonly shown: readonly Dish[] }) {
  const [width, setWidth] = useState(0);
  const { fontScale } = useWindowDimensions();

  const columns = cookbookColumns({ width, fontScale });
  return (
    <View
      className="-mx-1.5"
      // An unmeasured grid stays invisible instead of flashing a single column.
      style={{ opacity: width === 0 ? 0 : 1 }}
      onLayout={(event) => {
        // Web reports zero while the recipe hides this grid. Back needs its last visible columns.
        const next = event.nativeEvent.layout.width;
        if (next > 0) setWidth(next);
      }}
    >
      <View className="flex-row flex-wrap">
        {Arr.map(shown, (dish) => (
          <View
            key={dish.recipe.recipe}
            className="px-1.5 pb-4"
            style={{ width: `${100 / columns}%` }}
          >
            <RecipeCard dish={dish} />
          </View>
        ))}
      </View>
    </View>
  );
}

/** P0 empty collection and P1 recipes. A tap on + adds a usual batch at 1×, undated. */
export function PlanScreen() {
  const fade = useFlightFade("card");
  return (
    <Animated.View style={[{ flex: 1 }, fade]}>
      <CookbookPage />
    </Animated.View>
  );
}

function CookbookPage() {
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
        <EmptyState symbol="pot" message={t("Zatím žádné recepty", "Рецептів поки немає")} />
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

type IngredientModal =
  | { readonly kind: "line"; readonly recipe: Recipe; readonly index: number }
  | { readonly kind: "item"; readonly item: string; readonly name: string };

function IngredientRow({
  recipe,
  row,
  open,
  list,
}: {
  readonly recipe: Recipe;
  readonly open: (modal: IngredientModal) => void;
  readonly row: ReturnType<typeof ingredientRows>[number];
  readonly list: List;
}) {
  const { line: i, index, last } = row;
  const send = useSend();
  const displayName = useLocalizedName({
    kind: "ingredient",
    id: i.item,
    fallbackName: i.name,
  });
  const editLine = () => open({ kind: "line", recipe, index });
  const editItem = () => open({ kind: "item", item: i.item, name: i.name });
  const amount = ingredientAmount(list)(i);
  return (
    <ActionRow
      index={index}
      last={last}
      name={displayName}
      amount={amount}
      leading={
        <ItemPhoto
          onPress={editLine}
          item={i.item}
          id={list.itemPhotos.get(i.item) ?? ""}
          name={displayName}
        />
      }
      onPress={editLine}
      onEdit={editItem}
      onDelete={() => send(changeIngredients({ from: index })(recipe))}
      onMove={(to) => send(changeIngredients({ from: index, to })(recipe))}
    >
      <View className="min-h-16 flex-row items-center gap-3 py-3">
        <View className="flex-1">
          <Text variant="strong">{displayName}</Text>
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
  const [modal, setModal] = useState<IngredientModal | undefined>(undefined);
  const close = () => setModal(undefined);
  return (
    <View>
      {Arr.map(ingredientRows(recipe), (row) => (
        <IngredientRow open={setModal} key={row.key} recipe={recipe} row={row} list={list} />
      ))}
      {modal !== undefined && modal.kind === "line" && (
        <IngredientEditor selection={modal} close={close} />
      )}
      {modal !== undefined && modal.kind === "item" && (
        <PantryItemSheet key={modal.item} item={modal.item} name={modal.name} onClose={close} />
      )}
    </View>
  );
}

// Browser history already moved by the time a web back press arrives.
const interceptBack = Platform.OS !== "web";
const skipReturnMotion = (reduced: boolean, key: string) =>
  reduced || flights.endpoint("card", key) === undefined;

function useHeroFlight(dish: Recipe) {
  const key = dish.recipe;
  const { width } = useWindowDimensions();
  const endpoint = useFlightEndpoint({
    role: "hero",
    key,
    photoId: dish.photo,
    frames: heroFrames(width),
  });
  const reduced = useReducedMotion();
  const [leaving, setLeaving] = useState(false);
  const leave = (go: () => void) => {
    if (leaving === true) return go();
    setLeaving(true);
    launchFlight({
      key,
      endpoint,
      title: dish.name,
      direction: "close",
      reduced: skipReturnMotion(reduced, key),
      go,
    });
  };
  usePreventRemove(interceptBack && !reduced && leaving === false, ({ data, repeat }) =>
    data.action.type === "GO_BACK" || data.action.type === "POP" ? leave(repeat) : repeat(),
  );
  return { endpoint, hidden: useFlightHidden(key), back: () => leave(router.back) };
}

/** P2: a dish's ingredients. Edit it or add it to the next shop. */
export function RecipeScreen() {
  const params = useLocalSearchParams<{ recipe?: string }>();
  const { list } = useHousehold();

  const recipe = Arr.findFirst(list.recipes, (r) => r.recipe === param(params.recipe));
  if (Option.isNone(recipe))
    return <Page onBack={router.back} title={t("Recept nenalezen", "Рецепт не знайдено")} />;
  return <RecipeDetail key={recipe.value.recipe} dish={recipe.value} plan={list.plan} />;
}

const hiddenStyle = { opacity: 0 };
const styles = StyleSheet.create({
  ingredientsClip: { overflow: "hidden" },
});

function RecipeDetail({ dish, plan }: { readonly dish: Recipe; readonly plan: List["plan"] }) {
  const { width } = useWindowDimensions();
  const reduced = useReducedMotion();
  const title = useLocalizedName({ kind: "recipe", id: dish.recipe, fallbackName: dish.name });
  const { endpoint, hidden, back } = useHeroFlight(dish);
  const fade = useFlightFade("hero");
  const ingredients = useIngredientsEntrance({ key: dish.recipe, reduced });
  return (
    <Animated.View style={[{ flex: 1 }, fade]}>
      <Page
        reorderable
        footer={
          <PlanControls recipe={dish} batches={Arr.filter(plan, (b) => b.recipe === dish.recipe)} />
        }
        onBack={back}
        onEdit={() => router.push({ pathname: "/recipe-edit", params: { recipe: dish.recipe } })}
        title={title}
        titleRef={endpoint.title}
        titleStyle={hidden ? hiddenStyle : undefined}
      >
        <View className="relative">
          <TextureBackdrop kind="recipe" id={dish.recipe} />
          <View
            testID="recipe-hero"
            ref={endpoint.photo}
            collapsable={false}
            className="w-full"
            onLayout={endpoint.onLayout}
            style={{ opacity: hidden ? 0 : 1 }}
          >
            <ResolvedQuickPhoto
              className="h-48 w-full rounded-2xl overflow-hidden"
              source={endpoint.source}
              target={{ recipe: dish }}
            />
          </View>
          <View style={ingredients.clipping ? styles.ingredientsClip : undefined}>
            <Animated.View
              testID="recipe-ingredients"
              style={[{ paddingTop: pageMetrics(width).gap }, ingredients.style]}
            >
              <Ingredients recipe={dish} />
            </Animated.View>
          </View>
        </View>
      </Page>
    </Animated.View>
  );
}

function CreateRecipeEditor() {
  const [draft, setDraft] = useState<RecipeDraft>(() => recipeDraft(undefined));
  const { save, error, pending } = useRecipeCreate({ draft, onSaved: router.back });
  return (
    <Page
      footer={
        <Button disabled={pending} label={t("Uložit recept", "Зберегти рецепт")} onPress={save} />
      }
      onBack={router.back}
      title={recipeTitle(undefined)}
    >
      <Field
        label={t("Název jídla", "Назва страви")}
        onChangeText={(name) => setDraft((latest) => ({ ...latest, name }))}
        placeholder={t("Např. Bramboráky", "Напр., Деруни")}
        value={draft.name}
      />

      <IngredientList draft={draft} update={setDraft} />
      <ErrorNote error={error} />
    </Page>
  );
}

/** Edits save after a pause, when a field is left, and when the editor closes. */
function EditRecipeEditor({ recipe }: { readonly recipe: Recipe }) {
  const editor = useRecipeAutosave({ recipe, onClose: router.back });
  const { draft, update } = editor;
  return (
    <Page onBack={editor.close} title={recipeTitle(recipe)}>
      <Field
        label={t("Název jídla", "Назва страви")}
        onChangeText={(name) => update((latest) => ({ ...latest, name }))}
        placeholder={t("Např. Bramboráky", "Напр., Деруни")}
        value={draft.name}
      />
      <QuickPhoto
        className="aspect-video overflow-hidden rounded-2xl"
        target={{ recipe }}
        id={recipe.photo}
      />
      <IngredientList draft={draft} onFinish={editor.finishField} update={update} />
      <ErrorNote error={editor.error} />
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
