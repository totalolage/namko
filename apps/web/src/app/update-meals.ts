import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { ingredientNamed } from "../../../../packages/core/src/ingredient-lookup";
import type { Intent } from "../household";
import { t } from "../locale";
import {
  amountInput,
  checkIntent,
  defaultShare,
  parseAmount,
  projection,
  type Recipe,
  rowKey,
} from "../present";
import { AppDef } from "./def";
import type { DraftIngredient, RecipeDraft } from "./messages";
import { invalidAmount, perform, record } from "./update-list";

const blank: DraftIngredient = { item: "", name: "", amount: "", unit: "" };

const draftOf = (recipe: Recipe): RecipeDraft => ({
  recipe: recipe.recipe,
  base: recipe.base,
  name: recipe.name,
  photo: recipe.photo,
  uploading: false,
  lookup: null,
  ingredients: Arr.map(recipe.ingredients, (i) => ({
    item: i.item,
    name: i.name,
    unit: i.unit,
    amount: amountInput(i.amount),
  })),
});

interface Parsed {
  readonly item: string;
  readonly name: string;
  readonly unit: string;
  readonly amount: number | null;
}

const parseIngredients = (
  draft: RecipeDraft,
  catalog: ReadonlyMap<string, string>,
): Parsed[] | null => {
  const parsed: Parsed[] = [];
  for (const line of draft.ingredients) {
    const name = Str.trim(line.name);
    if (name === "") continue;
    const amount = parseAmount(line.amount);
    if (amount === "invalid") return null;
    const item = line.item || (ingredientNamed(name)(catalog) ?? "");
    parsed.push({
      item,
      name: catalog.get(item) ?? name,
      unit: amount === null ? "" : Str.trim(line.unit),
      amount,
    });
  }
  return parsed;
};

const same = (a: readonly Parsed[], b: Recipe["ingredients"]) =>
  a.length === b.length &&
  Arr.every(a, (x, index) => {
    const y = b[index];
    return y !== undefined && x.item === y.item && x.unit === y.unit && x.amount === y.amount;
  });

/** Submit only the fields that changed, so independent edits merge (S7). */
const submittedRecipe = AppDef.update("SubmittedRecipe", ($) => {
  const draft = $.model.editor;
  if (draft === null) return $.model;
  const name = Str.trim(draft.name);
  if (name === "") return $.evolve({ editorError: t("Pojmenujte jídlo.", "Назвіть страву.") });
  if (draft.uploading)
    return $.evolve({
      editorError: t(
        "Počkejte, než se fotka uloží do fronty.",
        "Зачекайте, доки фото додасться до черги.",
      ),
    });
  const shop = projection($.model.client.operations);
  const ingredients = parseIngredients(draft, shop.catalog);
  if (ingredients === null) return $.evolve({ editorError: invalidAmount() });
  const previous = Option.getOrUndefined(
    Arr.findFirst(shop.recipes, (r) => r.recipe === draft.recipe),
  );
  const changed = {
    name: previous?.name === name ? null : name,
    photo: (previous?.photo ?? "") === draft.photo ? null : draft.photo,
    ingredients:
      previous !== undefined && same(ingredients, previous.ingredients) ? null : ingredients,
  };
  const nothing =
    previous !== undefined &&
    changed.name === null &&
    changed.photo === null &&
    changed.ingredients === null;
  const next = $.evolve({ editor: null, editorError: null, viewing: previous?.recipe ?? null });
  return nothing
    ? next
    : next.run(perform({ _tag: "SaveRecipe", recipe: draft.recipe, base: draft.base, ...changed }));
});

/** Typing a name filters its lookup; a typed exact name still refers to that household item. */
const updatedIngredient = AppDef.update("UpdatedIngredient", ($, { index, field, value }) => {
  const catalog = projection($.model.client.operations).catalog;
  return $.evolve({
    editorError: null,
    editor: (editor) =>
      editor === null
        ? null
        : {
            ...editor,
            lookup: field === "name" ? { line: index, active: -1 } : null,
            ingredients: Arr.map(editor.ingredients, (line, at) => {
              if (at !== index) return line;
              if (field !== "name") return { ...line, [field]: value };
              return { ...line, name: value, item: ingredientNamed(value)(catalog) ?? "" };
            }),
          },
  });
});

/** A picked household item keeps its identity and name; an empty item is created on save. */
const pickedIngredient = AppDef.update("PickedIngredient", ($, { index, item, name }) =>
  $.evolve({
    editorError: null,
    editor: (editor) =>
      editor === null
        ? null
        : {
            ...editor,
            lookup: null,
            ingredients: Arr.map(editor.ingredients, (line, at) =>
              at === index ? { ...line, item, name } : line,
            ),
          },
  }),
);

const confirmedKitchen = AppDef.update("ConfirmedKitchen", ($) => {
  const excluded = new Set($.model.excluded);
  const intents: Intent[] = [];
  for (const need of projection($.model.client.operations).kitchen) {
    const key = rowKey(need);
    if (excluded.has(key)) continue;
    const typed = $.model.shares[key];
    const share = typed === undefined ? defaultShare(need) : parseAmount(typed);
    if (share === "invalid")
      return $.evolve({
        notice: t(
          `Zkontrolujte množství u položky ${need.name}.`,
          `Перевірте кількість товару ${need.name}.`,
        ),
      });
    intents.push(checkIntent({ need, share }));
  }
  return $.evolve({ kitchen: "closed", excluded: [], shares: {} }).run(...Arr.map(intents, record));
});

const pickedPhoto = AppDef.update("PickedPhoto", ($, { files }) => {
  const [file] = files;
  if (file === undefined || $.model.editor === null) return $.model;
  return $.evolve({
    editor: (editor) => (editor === null ? null : { ...editor, uploading: true }),
  }).run(perform({ _tag: "Photo", file }));
});

const clickedEditRecipe = AppDef.update("ClickedEditRecipe", ($, { recipe }) => {
  const found = Arr.findFirst(
    projection($.model.client.operations).recipes,
    (r) => r.recipe === recipe,
  );
  return Option.match(found, {
    onNone: () => $.model,
    onSome: (dish) => $.evolve({ editor: draftOf(dish), editorError: null }),
  });
});

const confirmedMerge = AppDef.update("ConfirmedMerge", ($) => {
  const merge = $.model.merge;
  if (merge === null || merge.from === "" || merge.into === "" || merge.from === merge.into)
    return $.model;
  return $.evolve({ merge: null }).run(
    record({ kind: "merge", item: merge.from, into: merge.into }),
  );
});

const failedPhoto = AppDef.update("FailedPhoto", ($, { reason }) =>
  $.evolve({
    editor: (editor) => (editor === null ? null : { ...editor, uploading: false }),
    editorError:
      reason === "offline"
        ? t(
            "Až budete online, zkuste fotku uložit znovu.",
            "Підключіться до інтернету й спробуйте зберегти фото ще раз.",
          )
        : t(
            "Fotku se nepodařilo uložit. Zkuste jinou.",
            "Не вдалося зберегти фото. Спробуйте інше.",
          ),
  }),
);

/** Applies a change to the open recipe editor; without one there is nothing to change. */
const editing =
  (change: (editor: RecipeDraft) => RecipeDraft) =>
  (editor: RecipeDraft | null): RecipeDraft | null =>
    editor === null ? null : change(editor);

const lookupUpdates = {
  OpenedIngredientLookup: AppDef.update("OpenedIngredientLookup", ($, { index, active }) =>
    $.evolve({ editor: editing((editor) => ({ ...editor, lookup: { line: index, active } })) }),
  ),
  ClosedIngredientLookup: AppDef.update("ClosedIngredientLookup", ($) =>
    $.evolve({ editor: editing((editor) => ({ ...editor, lookup: null })) }),
  ),
  PickedIngredient: pickedIngredient,
  ClickedAddIngredient: AppDef.update("ClickedAddIngredient", ($) =>
    $.evolve({
      editor: editing((editor) => ({
        ...editor,
        lookup: null,
        ingredients: [...editor.ingredients, blank],
      })),
    }),
  ),
  ClickedRemoveIngredient: AppDef.update("ClickedRemoveIngredient", ($, { index }) =>
    $.evolve({
      editor: editing((editor) => ({
        ...editor,
        lookup: null,
        ingredients: Arr.remove(editor.ingredients, index),
      })),
    }),
  ),
} as const;

export const mealUpdates = {
  UpdatedRecipeSearch: AppDef.update("UpdatedRecipeSearch", ($, { query }) =>
    $.evolve({ recipeQuery: query }),
  ),
  OpenedRecipe: AppDef.update("OpenedRecipe", ($, { recipe }) => $.evolve({ viewing: recipe })),
  ClosedRecipe: AppDef.update("ClosedRecipe", ($) => $.evolve({ viewing: null })),
  ClickedNewRecipe: AppDef.update("ClickedNewRecipe", ($) =>
    $.evolve({
      editor: {
        recipe: "",
        base: "",
        name: "",
        photo: "",
        ingredients: [blank],
        uploading: false,
        lookup: null,
      },
      editorError: null,
    }),
  ),
  ClickedEditRecipe: clickedEditRecipe,
  UpdatedRecipeName: AppDef.update("UpdatedRecipeName", ($, { name }) =>
    $.evolve({
      editor: (editor) => (editor === null ? null : { ...editor, name }),
      editorError: null,
    }),
  ),
  UpdatedIngredient: updatedIngredient,
  ...lookupUpdates,
  PickedPhoto: pickedPhoto,
  UploadedPhoto: AppDef.update("UploadedPhoto", ($, { photo }) =>
    $.evolve({
      editor: (editor) => (editor === null ? null : { ...editor, photo, uploading: false }),
    }),
  ),
  FailedPhoto: failedPhoto,
  SubmittedRecipe: submittedRecipe,
  CancelledRecipe: AppDef.update("CancelledRecipe", ($) =>
    $.evolve({ editor: null, editorError: null }),
  ),
  ClickedPlanRecipe: AppDef.update("ClickedPlanRecipe", ($, { recipe }) =>
    $.run(perform({ _tag: "Plan", recipe })),
  ),
  ClickedMultiplier: AppDef.update("ClickedMultiplier", ($, { recipe, batch, multiplier }) =>
    $.run(record({ kind: "plan", recipe, batch, multiplier })),
  ),
  OpenedKitchen: AppDef.update("OpenedKitchen", ($) =>
    $.evolve({ kitchen: "check", excluded: [], shares: {} }),
  ),
  ToggledNeed: AppDef.update("ToggledNeed", ($, { key }) =>
    $.evolve({
      excluded: (excluded) =>
        Arr.contains(excluded, key) ? Arr.filter(excluded, (k) => k !== key) : [...excluded, key],
    }),
  ),
  UpdatedNeedShare: AppDef.update("UpdatedNeedShare", ($, { key, value }) =>
    $.evolve({ shares: (shares) => ({ ...shares, [key]: value }) }),
  ),
  ClickedAmounts: AppDef.update("ClickedAmounts", ($) => $.evolve({ kitchen: "amounts" })),
  ConfirmedKitchen: confirmedKitchen,
  ClosedKitchen: AppDef.update("ClosedKitchen", ($) => $.evolve({ kitchen: "closed" })),
  OpenedBatch: AppDef.update("OpenedBatch", ($, { batch }) => $.evolve({ batch })),
  ClosedBatch: AppDef.update("ClosedBatch", ($) => $.evolve({ batch: null })),
  ClickedCooked: AppDef.update("ClickedCooked", ($, { batch }) =>
    $.evolve({ batch: null }).run(record({ kind: "cook", batch })),
  ),
  ClickedDismissMissing: AppDef.update("ClickedDismissMissing", ($, { batch, item }) =>
    $.run(record({ kind: "dismiss", batch, item })),
  ),
  UpdatedHistorySearch: AppDef.update("UpdatedHistorySearch", ($, { query }) =>
    $.evolve({ historyQuery: query }),
  ),
  ClickedRestock: AppDef.update("ClickedRestock", ($, { item, name, unit, amount }) =>
    $.run(perform({ _tag: "AddItem", item, name, unit, amount })),
  ),
  ClickedSkip: AppDef.update("ClickedSkip", ($, { item, forever }) =>
    $.run(record({ kind: "skip", item, forever })),
  ),
  ClickedReAdd: AppDef.update("ClickedReAdd", ($, { item, name, unit, amount }) =>
    $.evolve({
      section: "list",
      draft: { item, name, unit, amount: amountInput(amount) },
      draftError: null,
    }),
  ),
  ClickedMerge: AppDef.update("ClickedMerge", ($) => $.evolve({ merge: { from: "", into: "" } })),
  PickedMerge: AppDef.update("PickedMerge", ($, { role, item }) =>
    $.evolve({ merge: (merge) => (merge === null ? null : { ...merge, [role]: item }) }),
  ),
  ConfirmedMerge: confirmedMerge,
  ClosedMerge: AppDef.update("ClosedMerge", ($) => $.evolve({ merge: null })),
} as const;
