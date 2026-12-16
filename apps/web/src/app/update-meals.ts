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
import type { DraftIngredient, PhotoTarget, RecipeDraft } from "./messages";
import type { AppModel } from "./model";
import {
  invalidAmount,
  perform,
  record,
  releasingDraft,
  sameName,
  withItemPhoto,
} from "./update-list";
import {
  busyFor,
  inEditor,
  isDraft,
  photoUpdates,
  releasing,
  settling,
  waitForPhoto,
} from "./update-photo";

const blank: DraftIngredient = {
  item: "",
  name: "",
  amount: "",
  unit: "",
  photo: "",
  preview: "",
};

/** Every local preview the editor shows. */
const editorPreviews = (editor: RecipeDraft | null) =>
  editor === null
    ? []
    : [
        ...releasing(editor.preview),
        ...Arr.flatMap(editor.ingredients, (line) => releasing(line.preview)),
      ];

/** Closes the editor: its photo task stops and its previews are freed. */
export const closingEditor = (model: AppModel) => {
  const { picture, commands } = settling({ model, owns: inEditor });
  return { picture, commands: [...commands, ...editorPreviews(model.editor)] };
};

const draftOf = (recipe: Recipe): RecipeDraft => ({
  recipe: recipe.recipe,
  base: recipe.base,
  name: recipe.name,
  photo: recipe.photo,
  preview: "",
  lookup: null,
  ingredients: Arr.map(recipe.ingredients, (i) => ({
    item: i.item,
    name: i.name,
    unit: i.unit,
    amount: amountInput(i.amount),
    photo: "",
    preview: "",
  })),
});

interface Parsed {
  readonly item: string;
  readonly name: string;
  readonly unit: string;
  readonly amount: number | null;
  readonly itemPhoto?: string;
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
      ...withItemPhoto(line.photo),
    });
  }
  return parsed;
};

const same = (a: readonly Parsed[], b: Recipe["ingredients"]) =>
  a.length === b.length &&
  Arr.every(a, (x, index) => {
    const y = b[index];
    return (
      y !== undefined &&
      x.item === y.item &&
      x.unit === y.unit &&
      x.amount === y.amount &&
      x.itemPhoto === undefined
    );
  });

/** Submit only the fields that changed, so independent edits merge (S7). A new item photo alone
 * still sends the ingredients, each line carrying only the photo chosen for it. */
const submittedRecipe = AppDef.update("SubmittedRecipe", ($) => {
  const draft = $.model.editor;
  if (draft === null) return $.model;
  const name = Str.trim(draft.name);
  if (name === "") return $.evolve({ editorError: t("Pojmenujte jídlo.", "Назвіть страву.") });
  if (busyFor(inEditor)($.model.picture)) return $.evolve({ editorError: waitForPhoto() });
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
  const closing = closingEditor($.model);
  const next = $.evolve({
    editor: null,
    editorError: null,
    viewing: previous?.recipe ?? null,
    picture: closing.picture,
  }).run(...closing.commands);
  return nothing
    ? next
    : next.run(perform({ _tag: "SaveRecipe", recipe: draft.recipe, base: draft.base, ...changed }));
});

const lineAt = (index: number) => (target: PhotoTarget) =>
  target._tag === "Ingredient" && target.line === index;

/**
 * Renames an ingredient line. A photo chosen for the line belonged to its old name, so it is
 * dropped, and a photo task still running for it stops.
 */
const renaming = (
  model: AppModel,
  index: number,
  renamed: { readonly item: string; readonly name: string; readonly lookup: RecipeDraft["lookup"] },
) => {
  const editor = model.editor;
  const line = editor?.ingredients[index];
  if (editor === null || line === undefined) return null;
  const unchanged = sameName({ before: line.name, after: renamed.name });
  const kept = unchanged ? line : { ...line, photo: "", preview: "" };
  const { picture, commands } = unchanged
    ? { picture: model.picture, commands: [] }
    : settling({ model, owns: lineAt(index) });
  return {
    editor: {
      ...editor,
      lookup: renamed.lookup,
      ingredients: Arr.map(editor.ingredients, (other, at) =>
        at === index ? { ...kept, item: renamed.item, name: renamed.name } : other,
      ),
    },
    picture,
    commands: unchanged ? commands : [...commands, ...releasing(line.preview)],
  };
};

/** Typing a name filters its lookup; a typed exact name still refers to that household item. */
const updatedIngredient = AppDef.update("UpdatedIngredient", ($, { index, field, value }) => {
  if (field !== "name")
    return $.evolve({
      editorError: null,
      editor: (editor) =>
        editor === null
          ? null
          : {
              ...editor,
              lookup: null,
              ingredients: Arr.map(editor.ingredients, (line, at) =>
                at === index ? { ...line, [field]: value } : line,
              ),
            },
    });
  const catalog = projection($.model.client.operations).catalog;
  const item = ingredientNamed(value)(catalog) ?? "";
  const next = renaming($.model, index, { item, name: value, lookup: { line: index, active: -1 } });
  if (next === null) return $.model;
  return $.evolve({ editorError: null, editor: next.editor, picture: next.picture }).run(
    ...next.commands,
  );
});

/** A picked household item keeps its identity and name; an empty item is created on save. */
const pickedIngredient = AppDef.update("PickedIngredient", ($, { index, item, name }) => {
  const next = renaming($.model, index, { item, name, lookup: null });
  if (next === null) return $.model;
  return $.evolve({ editorError: null, editor: next.editor, picture: next.picture }).run(
    ...next.commands,
  );
});

/** Removing a line frees its photo; a photo task for a later line follows it up by one. */
const clickedRemoveIngredient = AppDef.update("ClickedRemoveIngredient", ($, { index }) => {
  const editor = $.model.editor;
  const line = editor?.ingredients[index];
  if (editor === null || line === undefined) return $.model;
  const { picture, commands } = settling({ model: $.model, owns: lineAt(index) });
  const target = picture.target;
  const shifted =
    target._tag === "Ingredient" && target.line > index
      ? { ...picture, target: { ...target, line: target.line - 1 } }
      : picture;
  return $.evolve({
    picture: shifted,
    editor: { ...editor, lookup: null, ingredients: Arr.remove(editor.ingredients, index) },
  }).run(...commands, ...releasing(line.preview));
});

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
  ClickedRemoveIngredient: clickedRemoveIngredient,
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
        preview: "",
        ingredients: [blank],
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
  ...photoUpdates,
  SubmittedRecipe: submittedRecipe,
  CancelledRecipe: AppDef.update("CancelledRecipe", ($) => {
    const { picture, commands } = closingEditor($.model);
    return $.evolve({ editor: null, editorError: null, picture }).run(...commands);
  }),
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
  ClickedReAdd: AppDef.update("ClickedReAdd", ($, { item, name, unit, amount }) => {
    const { picture, commands } = settling({ model: $.model, owns: isDraft });
    return $.evolve({
      section: "list",
      draft: { item, name, unit, amount: amountInput(amount), photo: "", preview: "" },
      draftError: null,
      picture,
    }).run(...commands, ...releasingDraft($.model.draft));
  }),
  ClickedMerge: AppDef.update("ClickedMerge", ($) => $.evolve({ merge: { from: "", into: "" } })),
  PickedMerge: AppDef.update("PickedMerge", ($, { role, item }) =>
    $.evolve({ merge: (merge) => (merge === null ? null : { ...merge, [role]: item }) }),
  ),
  ConfirmedMerge: confirmedMerge,
  ClosedMerge: AppDef.update("ClosedMerge", ($) => $.evolve({ merge: null })),
} as const;
