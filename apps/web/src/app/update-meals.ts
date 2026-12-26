import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { itemTranslationAliases } from "../../../../packages/core/src/enrichment";
import type { Intent } from "../household";
import { kitchenNeeds, needKey, remainder, toBuy } from "../kitchen";
import { t } from "../locale";
import { amountInput, checkIntent, parseAmount, projection, type Recipe } from "../present";
import { canonicalUnitNamed } from "../units";
import { scheduleRecipe, stopEditing } from "./autosave";
import { AppDef } from "./def";
import type { CommittedRecipe, DraftIngredient, RecipeBaseline, RecipeDraft } from "./messages";
import type { AppModel } from "./model";
import { Perform, RequestRecipeImage } from "./perform";
import {
  applyCommittedBaseline,
  baselineOf,
  bindDraftItems,
  bindResolvedDraft,
  parseIngredients,
  recipeChanges,
} from "./recipe-changes";
import {
  closeRecipeImage,
  openRecipeImage,
  selectRecipeImageMode,
  submitRecipeImage,
  updateRecipeImageInstructions,
} from "./recipe-image";
import { perform, record } from "./update-list";

const blank: DraftIngredient = {
  item: "",
  name: "",
  amount: "",
  unit: "",
  toTaste: false,
};

const freshKitchen = { missing: [], stock: {}, shares: {} } as const;

const draftOf = (recipe: Recipe): RecipeDraft => ({
  recipe: recipe.recipe,
  base: recipe.base,
  name: recipe.name,
  lookup: null,
  ingredients: Arr.map(recipe.ingredients, (i) => ({
    item: i.item,
    name: i.name,
    unit: i.unit,
    amount: amountInput(i.amount),
    toTaste: i.toTaste === true,
  })),
});

const missingName = () => t("Pojmenujte jídlo.", "Назвіть страву.");

/** Items just committed locally before ChangedClient has mirrored that op into operations. */
const pendingCatalogOf = (
  operations: AppModel["client"]["operations"],
  saved: RecipeBaseline,
): ReadonlyMap<string, string> | undefined => {
  if (saved.ingredientsBase === "" || Arr.some(operations, (op) => op.id === saved.ingredientsBase))
    return undefined;
  const entries = Arr.flatMap(saved.ingredients, (line) =>
    line.item === "" ? [] : [[line.item, line.name] as const],
  );
  return entries.length > 0 ? new Map(entries) : undefined;
};

/** Compare with what this editor last sent, so a remote edit isn't mistaken for a local one. */
export const recipeEdit = (model: AppModel) => {
  const { editor, savedRecipe } = model;
  const idle = { editor, savedRecipe, editorError: null, commands: [] };
  if (editor === null || savedRecipe === null) return idle;
  const shop = projection(model.client.operations);
  const aliases = itemTranslationAliases({ manifest: model.enrichment, catalog: shop.catalog });
  const pendingCatalog = pendingCatalogOf(model.client.operations, savedRecipe);
  const unnamed = Str.trim(editor.name) === "";
  const parsed = parseIngredients(editor)({ ...shop, aliases, pendingCatalog });
  const error = unnamed ? missingName() : parsed.ok ? null : parsed.error;
  const steps = recipeChanges({
    name: unnamed ? savedRecipe.name : editor.name,
    ingredients: parsed.ok ? parsed.value : savedRecipe.ingredients,
    savedRecipe,
    shop,
    aliases,
  });
  const nextSaved = steps.at(-1)?.next ?? savedRecipe;
  const nextEditor = parsed.ok
    ? bindResolvedDraft({ editor, catalog: shop.catalog, aliases })
    : editor;
  const commands = Arr.map(steps, (step) =>
    Perform.make({
      action: step.action,
      origin: { membership: model.client.membership, previous: step.previous },
    }),
  );
  return { editor: nextEditor, savedRecipe: nextSaved, editorError: error, commands };
};

/** Carries committed item IDs and bases back into an open editor without clobbering newer edits. */
export const committedRecipe = (input: {
  readonly model: AppModel;
  readonly committed: CommittedRecipe;
}) => {
  const { model, committed } = input;
  if (model.client.membership !== committed.membership) return {};
  const editor =
    model.editor?.recipe === committed.recipe && committed.ingredients !== undefined
      ? bindDraftItems(committed.ingredients)(model.editor)
      : model.editor;
  const savedRecipe =
    model.savedRecipe?.recipe === committed.recipe
      ? applyCommittedBaseline(committed)(model.savedRecipe)
      : model.savedRecipe;
  return { editor, savedRecipe };
};

/** Only a new recipe is created explicitly; an existing one saves as it is edited. */
const submittedRecipe = AppDef.update("SubmittedRecipe", ($) => {
  const draft = $.model.editor;
  if (draft === null || draft.recipe !== "") return $.model;
  const name = Str.trim(draft.name);
  if (name === "") return $.evolve({ editorError: missingName() });
  const shop = projection($.model.client.operations);
  const aliases = itemTranslationAliases({ manifest: $.model.enrichment, catalog: shop.catalog });
  const parsed = parseIngredients(draft)({ ...shop, aliases });
  if (!parsed.ok) return $.evolve({ editorError: parsed.error });
  return $.evolve({ editor: null, editorError: null, viewing: null }).run(
    perform({
      _tag: "SaveRecipe",
      recipe: "",
      base: "",
      name,
      ingredients: parsed.value,
    }),
  );
});

/** Applies a change to the open recipe editor; without one there is nothing to change. */
const editing =
  (change: (editor: RecipeDraft) => RecipeDraft) =>
  (editor: RecipeDraft | null): RecipeDraft | null =>
    editor === null ? null : change(editor);

type Lookup = RecipeDraft["lookup"];

/** Changes one line of the open editor, and which lookup is open. */
const changingLine =
  (index: number, lookup: Lookup, change: Partial<DraftIngredient>) =>
  (editor: RecipeDraft | null): RecipeDraft | null =>
    editor === null
      ? null
      : {
          ...editor,
          lookup,
          ingredients: Arr.map(editor.ingredients, (line, at) =>
            at === index ? { ...line, ...change } : line,
          ),
        };

/**
 * Typing filters the lookup of a name or unit. Typing in the ingredient field clears its chosen
 * item so existing catalog items are never renamed; new names resolve on save after leaving the field.
 */
const updatedIngredient = AppDef.update("UpdatedIngredient", ($, { index, field, value }) => {
  if (field === "amount")
    return $.evolve({
      editorError: null,
      editor: changingLine(index, null, { amount: value }),
    }).run(...scheduleRecipe($.model));
  const lookup: Lookup = { line: index, field, active: -1, typed: value };
  if (field === "unit") {
    const unit = canonicalUnitNamed(projection($.model.client.operations).units)(value) ?? value;
    return $.evolve({ editorError: null, editor: changingLine(index, lookup, { unit }) }).run(
      ...scheduleRecipe($.model),
    );
  }
  const line = $.model.editor?.ingredients[index];
  const replacing = line !== undefined && (line.item !== "" || line.replacing === true);
  return $.evolve({
    editorError: null,
    editor: changingLine(index, lookup, { item: "", name: value, replacing }),
  }).run(...scheduleRecipe($.model));
});

/** Opening keeps the text typed so far only while the same field stays open. */
const openedIngredientLookup = AppDef.update(
  "OpenedIngredientLookup",
  ($, { index, field, active }) =>
    $.evolve({
      editor: editing((editor) => {
        const open = editor.lookup;
        const typed = open?.line === index && open.field === field ? open.typed : null;
        return { ...editor, lookup: { line: index, field, active, typed } };
      }),
    }),
);

const toggledToTaste = AppDef.update("ToggledToTaste", ($, { index }) => {
  const line = $.model.editor?.ingredients[index];
  if (line === undefined) return $.model;
  return $.evolve({
    editorError: null,
    editor: changingLine(index, null, { toTaste: !line.toTaste }),
  }).run(...scheduleRecipe($.model));
});

/** Choosing an existing household item or draft name fills its canonical name. */
const pickedIngredient = AppDef.update("PickedIngredient", ($, { index, item, name }) =>
  $.evolve({ editorError: null, editor: changingLine(index, null, { item, name }) }).run(
    ...scheduleRecipe($.model),
  ),
);

const clickedRemoveIngredient = AppDef.update("ClickedRemoveIngredient", ($, { index }) => {
  const editor = $.model.editor;
  if (editor === null || editor.ingredients[index] === undefined) return $.model;
  return $.evolve({
    editorError: null,
    editor: {
      ...editor,
      lookup: null,
      ingredients: Arr.remove(editor.ingredients, index),
    },
  }).run(...scheduleRecipe($.model));
});

/** Only needs marked missing reach the list, less what is at home. */
const confirmedKitchen = AppDef.update("ConfirmedKitchen", ($) => {
  const { reviewing, needs } = kitchenNeeds(projection($.model.client.operations).kitchen);
  const intents: Intent[] = [];
  for (const need of needs) {
    const key = needKey(need);
    const stock = $.model.stock[key] ?? 0;
    if (!($.model.missing.includes(key) && (reviewing || toBuy({ need, stock })))) continue;
    const typed = $.model.shares[key];
    const share = typed === undefined ? remainder({ need, stock }) : parseAmount(typed);
    if (share === "invalid")
      return $.evolve({
        notice: t(
          `Zkontrolujte množství u položky ${need.name}.`,
          `Перевірте кількість товару ${need.name}.`,
        ),
      });
    intents.push(checkIntent({ need, share }));
  }
  return $.evolve({ ...freshKitchen, kitchen: "closed" }).run(...Arr.map(intents, record));
});

const without = (shares: AppModel["shares"], key: string) => {
  const { [key]: _typed, ...rest } = shares;
  return rest;
};

const kitchenUpdates = {
  /** Each check starts fresh. A changed plan starts with every affected need chosen. */
  OpenedKitchen: AppDef.update("OpenedKitchen", ($) =>
    $.evolve(openKitchenState($.model.client.operations)),
  ),
  ToggledNeed: AppDef.update("ToggledNeed", ($, { key }) =>
    $.evolve({
      missing: (missing) =>
        Arr.contains(missing, key) ? Arr.filter(missing, (k) => k !== key) : [...missing, key],
    }),
  ),
  /** New stock replaces an amount typed for the old one. */
  UpdatedStock: AppDef.update("UpdatedStock", ($, { key, amount }) =>
    $.evolve({
      stock: (stock) => ({ ...stock, [key]: amount }),
      shares: (shares) => without(shares, key),
    }),
  ),
  UpdatedNeedShare: AppDef.update("UpdatedNeedShare", ($, { key, value }) =>
    $.evolve({ shares: (shares) => ({ ...shares, [key]: value }) }),
  ),
  ClickedAmounts: AppDef.update("ClickedAmounts", ($) => $.evolve({ kitchen: "amounts" })),
  ClickedBackToStock: AppDef.update("ClickedBackToStock", ($) => $.evolve({ kitchen: "check" })),
  ConfirmedKitchen: confirmedKitchen,
  ClosedKitchen: AppDef.update("ClosedKitchen", ($) => $.evolve({ kitchen: "closed" })),
} as const;

const clickedEditRecipe = AppDef.update("ClickedEditRecipe", ($, { recipe }) => {
  const found = Arr.findFirst(
    projection($.model.client.operations).recipes,
    (r) => r.recipe === recipe,
  );
  return Option.match(found, {
    onNone: () => $.model,
    onSome: (dish) =>
      $.evolve({
        editor: draftOf(dish),
        savedRecipe: baselineOf(dish),
        editorError: null,
        recipeImage: null,
      }),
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

const lookupUpdates = {
  OpenedIngredientLookup: openedIngredientLookup,
  ClosedIngredientLookup: AppDef.update("ClosedIngredientLookup", ($) =>
    $.evolve({ editor: editing((editor) => ({ ...editor, lookup: null })) }).run(
      ...scheduleRecipe($.model),
    ),
  ),
  PickedIngredient: pickedIngredient,
  PickedUnit: AppDef.update("PickedUnit", ($, { index, unit }) =>
    $.evolve({ editorError: null, editor: changingLine(index, null, { unit }) }).run(
      ...scheduleRecipe($.model),
    ),
  ),
  ToggledToTaste: toggledToTaste,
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

const recipeImageUpdates = {
  OpenedRecipeImage: AppDef.update("OpenedRecipeImage", ($) =>
    $.evolve({ recipeImage: openRecipeImage($.model) }),
  ),
  ClosedRecipeImage: AppDef.update("ClosedRecipeImage", ($) =>
    $.evolve({ recipeImage: closeRecipeImage($.model.recipeImage) }),
  ),
  SelectedRecipeImageMode: AppDef.update("SelectedRecipeImageMode", ($, { mode }) =>
    $.evolve({ recipeImage: selectRecipeImageMode({ current: $.model.recipeImage, mode }) }),
  ),
  UpdatedRecipeImageInstructions: AppDef.update("UpdatedRecipeImageInstructions", ($, { value }) =>
    $.evolve({
      recipeImage: updateRecipeImageInstructions({ current: $.model.recipeImage, value }),
    }),
  ),
  SubmittedRecipeImage: AppDef.update("SubmittedRecipeImage", ($) => {
    const result = submitRecipeImage($.model);
    if (result.kind === "noop") return $.model;
    if (result.kind === "error") return $.evolve({ recipeImage: result.recipeImage });
    return $.evolve({ recipeImage: result.recipeImage }).run(
      RequestRecipeImage.make({ action: result.action }),
    );
  }),
} as const;

export const mealUpdates = {
  UpdatedRecipeSearch: AppDef.update("UpdatedRecipeSearch", ($, { query }) =>
    $.evolve({ recipeQuery: query }),
  ),
  OpenedRecipe: AppDef.update("OpenedRecipe", ($, { recipe }) => $.evolve({ viewing: recipe })),
  ClosedRecipe: AppDef.update("ClosedRecipe", ($) => $.evolve({ viewing: null })),
  ClickedNewRecipe: AppDef.update("ClickedNewRecipe", ($) =>
    $.evolve({
      editor: emptyRecipeDraft(),
      editorError: null,
      recipeImage: null,
    }),
  ),
  ClickedEditRecipe: clickedEditRecipe,
  UpdatedRecipeName: AppDef.update("UpdatedRecipeName", ($, { name }) =>
    $.evolve({
      editor: (editor) => (editor === null ? null : { ...editor, name }),
      editorError: null,
    }).run(...scheduleRecipe($.model)),
  ),
  UpdatedIngredient: updatedIngredient,
  ...lookupUpdates,
  SubmittedRecipe: submittedRecipe,
  CancelledRecipe: AppDef.update("CancelledRecipe", ($) => {
    const edit = recipeEdit($.model);
    return $.evolve({
      editor: null,
      savedRecipe: null,
      editorError: null,
      recipeImage: null,
      notice: edit.editorError ?? $.model.notice,
    }).run(stopEditing(), ...edit.commands);
  }),
  ...recipeImageUpdates,
  ClickedPlanRecipe: AppDef.update("ClickedPlanRecipe", ($, { recipe }) =>
    $.run(perform({ _tag: "Plan", recipe })),
  ),
  ClickedMultiplier: AppDef.update("ClickedMultiplier", ($, { recipe, batch, multiplier }) =>
    $.run(record({ kind: "plan", recipe, batch, multiplier })),
  ),
  ...kitchenUpdates,
  ClickedHomeOpenKitchen: AppDef.update("ClickedHomeOpenKitchen", ($) =>
    $.evolve({
      section: "plan",
      ...openKitchenState($.model.client.operations),
    }),
  ),
  ClickedHomeStartRecipe: AppDef.update("ClickedHomeStartRecipe", ($) =>
    $.evolve({
      section: "plan",
      editor: emptyRecipeDraft(),
      editorError: null,
      recipeImage: null,
    }),
  ),
  ClickedHomeOpenBatch: AppDef.update("ClickedHomeOpenBatch", ($, { batch }) =>
    $.evolve({ section: "cooking", batch }),
  ),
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
      draft: {
        active: null,
        item,
        name,
        unit,
        unitLookup: null,
        amount: amountInput(amount),
      },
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

function emptyRecipeDraft(): RecipeDraft {
  return {
    recipe: "",
    base: "",
    name: "",
    ingredients: [blank],
    lookup: null,
  };
}

function openKitchenState(operations: AppModel["client"]["operations"]) {
  const { reviewing, needs } = kitchenNeeds(projection(operations).kitchen);
  return {
    ...freshKitchen,
    kitchen: "check" as const,
    missing: reviewing ? Arr.map(needs, needKey) : [],
  };
}
