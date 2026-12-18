import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import type { Intent } from "../household";
import { kitchenNeeds, needKey, remainder, toBuy } from "../kitchen";
import { t } from "../locale";
import { addPack, checkFreshName, withPendingPack } from "../new-ingredient";
import {
  amountInput,
  checkIntent,
  type Projection,
  parseAmount,
  projection,
  type Recipe,
} from "../present";
import { unitNamed } from "../units";
import { scheduleRecipe, stopEditing } from "./autosave";
import { AppDef } from "./def";
import type { DraftIngredient, FreshIngredient, NewIngredientDraft, RecipeDraft } from "./messages";
import type { AppModel } from "./model";
import { Perform } from "./perform";
import { parseIngredients, recipeChanges, sentFresh } from "./recipe-changes";
import { perform, record, releasingDraft } from "./update-list";
import {
  busyFor,
  inEditor,
  isDraft,
  isNewIngredient,
  photoUpdates,
  releasing,
  settling,
  waitForPhoto,
} from "./update-photo";

const blank: DraftIngredient = {
  item: "",
  fresh: false,
  name: "",
  amount: "",
  unit: "",
  toTaste: false,
};

const freshKitchen = { missing: [], stock: {}, shares: {} } as const;

/** Every local preview the editor shows, including staged new ingredients and the open modal. */
const editorPreviews = (editor: RecipeDraft | null) =>
  editor === null
    ? []
    : [
        ...releasing(editor.preview),
        ...releasing(editor.creating?.preview ?? ""),
        ...Arr.flatMap(editor.fresh, (item) => releasing(item.preview)),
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
  fresh: [],
  nextFresh: 1,
  creating: null,
  suppressFocus: null,
  ingredients: Arr.map(recipe.ingredients, (i) => ({
    item: i.item,
    fresh: false,
    name: i.name,
    unit: i.unit,
    amount: amountInput(i.amount),
    toTaste: i.toTaste === true,
  })),
});

const missingName = () => t("Pojmenujte jídlo.", "Назвіть страву.");

/** An incomplete line shouldn't prevent an independent rename, or vice versa. */
const validFields = (editor: RecipeDraft, saved: RecipeDraft, shop: Projection) => {
  const unnamed = Str.trim(editor.name) === "";
  const sent = sentFresh(saved);
  const parsed = parseIngredients(editor)({ ...shop, sent });
  const fallback = parseIngredients(saved)({ ...shop, sent });
  return {
    draft: {
      ...editor,
      name: unnamed ? saved.name : editor.name,
      ingredients: parsed.ok ? editor.ingredients : saved.ingredients,
    },
    ingredients: parsed.ok ? parsed.value : fallback.ok ? fallback.value : [],
    error: unnamed ? missingName() : parsed.ok ? null : parsed.error,
  };
};

/** Compare with what this editor last sent, so a remote edit isn't mistaken for a local one. */
export const recipeEdit = (model: AppModel) => {
  const { editor, savedRecipe } = model;
  const idle = { savedRecipe, editorError: null, commands: [] };
  if (editor === null || savedRecipe === null) return idle;
  const shop = projection(model.client.operations);
  const fields = validFields(editor, savedRecipe, shop);
  const action = recipeChanges({
    editor: fields.draft,
    savedRecipe,
    shop,
    ingredients: fields.ingredients,
  });
  if (action === null) return { ...idle, editorError: fields.error };
  const command = Perform.make({
    action,
    origin: { membership: model.client.membership, previous: savedRecipe },
  });
  return { savedRecipe: fields.draft, editorError: fields.error, commands: [command] };
};

/** Only a new recipe is created explicitly; an existing one saves as it is edited. */
const submittedRecipe = AppDef.update("SubmittedRecipe", ($) => {
  const draft = $.model.editor;
  if (draft === null || draft.recipe !== "") return $.model;
  const name = Str.trim(draft.name);
  if (name === "") return $.evolve({ editorError: missingName() });
  if (busyFor(inEditor)($.model.picture)) return $.evolve({ editorError: waitForPhoto() });
  const parsed = parseIngredients(draft)(projection($.model.client.operations));
  if (!parsed.ok) return $.evolve({ editorError: parsed.error });
  const closing = closingEditor($.model);
  return $.evolve({ editor: null, editorError: null, viewing: null, picture: closing.picture }).run(
    ...closing.commands,
    perform({
      _tag: "SaveRecipe",
      recipe: "",
      base: "",
      name,
      photo: draft.photo || null,
      ingredients: parsed.value,
    }),
  );
});

/** Applies a change to the open recipe editor; without one there is nothing to change. */
const editing =
  (change: (editor: RecipeDraft) => RecipeDraft) =>
  (editor: RecipeDraft | null): RecipeDraft | null =>
    editor === null ? null : change(editor);

/** Applies a change to the open new-ingredient modal. */
const editingCreating =
  (change: (creating: NewIngredientDraft) => NewIngredientDraft) =>
  (editor: RecipeDraft | null): RecipeDraft | null =>
    editor === null || editor.creating === null
      ? editor
      : { ...editor, creating: change(editor.creating) };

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
          suppressFocus: null,
          ingredients: Arr.map(editor.ingredients, (line, at) =>
            at === index ? { ...line, ...change } : line,
          ),
        };

/**
 * Typing filters the lookup of a name or unit. Typing in the ingredient field clears its chosen
 * item so existing catalog items can never be renamed and new items require explicit creation.
 */
const updatedIngredient = AppDef.update("UpdatedIngredient", ($, { index, field, value }) => {
  if (field === "amount")
    return $.evolve({
      editorError: null,
      editor: changingLine(index, null, { amount: value }),
    }).run(...scheduleRecipe($.model));
  const lookup: Lookup = { line: index, field, active: -1, typed: value };
  if (field === "unit") {
    const unit = unitNamed(projection($.model.client.operations).units)(value) ?? value;
    return $.evolve({ editorError: null, editor: changingLine(index, lookup, { unit }) }).run(
      ...scheduleRecipe($.model),
    );
  }
  const line = $.model.editor?.ingredients[index];
  const replacing = line !== undefined && (line.item !== "" || line.replacing === true);
  return $.evolve({
    editorError: null,
    editor: changingLine(index, lookup, { item: "", fresh: false, name: value, replacing }),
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
        return { ...editor, suppressFocus: null, lookup: { line: index, field, active, typed } };
      }),
    }),
);

/** Focus restored after closing the modal must not immediately reopen the suggestions listbox. */
const focusedIngredientLookup = AppDef.update("FocusedIngredientLookup", ($, { index }) =>
  $.evolve({
    editor: editing((editor) => {
      if (editor.suppressFocus === index) return { ...editor, suppressFocus: null };
      const open = editor.lookup;
      const typed = open?.line === index && open.field === "name" ? open.typed : null;
      return {
        ...editor,
        suppressFocus: null,
        lookup: { line: index, field: "name", active: -1, typed },
      };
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

/** Choosing an existing household item or staged new item locks its identity and canonical name. */
const pickedIngredient = AppDef.update("PickedIngredient", ($, { index, item, name, fresh }) =>
  $.evolve({ editorError: null, editor: changingLine(index, null, { item, fresh, name }) }).run(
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
      suppressFocus: null,
      ingredients: Arr.remove(editor.ingredients, index),
    },
  }).run(...scheduleRecipe($.model));
});

const blankCreating = (line: number, name: string): NewIngredientDraft => ({
  line,
  name: Str.trim(name),
  photo: "",
  preview: "",
  packs: [],
  packAmount: "",
  packUnit: "",
  packLookup: null,
  packError: null,
});

/** Cancels the open new-ingredient modal, stops its photo task and frees its local preview. */
const closingCreating = (model: AppModel) => {
  const { picture, commands } = settling({ model, owns: isNewIngredient });
  const preview = model.editor?.creating?.preview ?? "";
  return { picture, commands: [...commands, ...releasing(preview)] };
};

const clickedAddPack = AppDef.update("ClickedAddPack", ($) => {
  const creating = $.model.editor?.creating;
  if (creating === null || creating === undefined) return $.model;
  const { units } = projection($.model.client.operations);
  const next = addPack({ amount: creating.packAmount, unit: creating.packUnit, units })(
    creating.packs,
  );
  if (!next.ok)
    return $.evolve({
      editor: editingCreating((c) => ({ ...c, packLookup: null, packError: next.error })),
    });
  return $.evolve({
    editor: editingCreating((c) => ({
      ...c,
      packs: next.packs,
      packAmount: "",
      packUnit: "",
      packLookup: null,
      packError: null,
    })),
  });
});

/** Stages a new ingredient in the recipe draft; nothing reaches the household until recipe save. */
const submittedNewIngredient = AppDef.update("SubmittedNewIngredient", ($) => {
  const editor = $.model.editor;
  const creating = editor?.creating;
  if (editor === null || creating === null || creating === undefined) return $.model;
  if (busyFor(isNewIngredient)($.model.picture))
    return $.evolve({ editor: editingCreating((c) => ({ ...c, packError: waitForPhoto() })) });
  const shop = projection($.model.client.operations);
  const check = checkFreshName({ catalog: shop.catalog, fresh: editor.fresh })(creating.name);
  if (check.kind !== "ok") return $.model;
  const packed = withPendingPack({
    amount: creating.packAmount,
    unit: creating.packUnit,
    units: shop.units,
  })(creating.packs);
  if (!packed.ok)
    return $.evolve({ editor: editingCreating((c) => ({ ...c, packError: packed.error })) });
  const entry: FreshIngredient = {
    id: String(editor.nextFresh),
    name: check.name,
    photo: creating.photo,
    preview: creating.preview,
    commonPacks: packed.packs,
  };
  return $.evolve({
    editorError: null,
    editor: {
      ...editor,
      lookup: null,
      creating: null,
      suppressFocus: creating.line,
      fresh: [...editor.fresh, entry],
      nextFresh: editor.nextFresh + 1,
      ingredients: Arr.map(editor.ingredients, (line, at) =>
        at === creating.line ? { ...line, item: entry.id, fresh: true, name: entry.name } : line,
      ),
    },
  }).run(...scheduleRecipe($.model));
});

const cancelledNewIngredient = AppDef.update("CancelledNewIngredient", ($) => {
  const creating = $.model.editor?.creating;
  if (creating === null || creating === undefined) return $.model;
  const closing = closingCreating($.model);
  return $.evolve({
    picture: closing.picture,
    editor: editing((editor) => ({ ...editor, creating: null, suppressFocus: creating.line })),
  }).run(...closing.commands, ...scheduleRecipe($.model));
});

const updatedNewIngredientName = AppDef.update("UpdatedNewIngredientName", ($, { name }) => {
  if (busyFor(isNewIngredient)($.model.picture)) return $.model;
  return $.evolve({ editor: editingCreating((c) => ({ ...c, name })) });
});

const updatedPackUnit = AppDef.update("UpdatedPackUnit", ($, { unit }) => {
  const resolved = unitNamed(projection($.model.client.operations).units)(unit) ?? unit;
  return $.evolve({
    editor: editingCreating((c) => ({
      ...c,
      packUnit: resolved,
      packLookup: { active: -1, typed: unit },
      packError: null,
    })),
  });
});

const pickedExistingFromNew = AppDef.update("PickedExistingFromNew", ($, { item, name, fresh }) => {
  const line = $.model.editor?.creating?.line;
  if (line === undefined) return $.model;
  const closing = closingCreating($.model);
  return $.evolve({
    editorError: null,
    picture: closing.picture,
    editor: editing((editor) => ({
      ...editor,
      creating: null,
      lookup: null,
      suppressFocus: line,
      ingredients: Arr.map(editor.ingredients, (other, at) =>
        at === line ? { ...other, item, fresh, name } : other,
      ),
    })),
  }).run(...closing.commands, ...scheduleRecipe($.model));
});

const newIngredientUpdates = {
  OpenedNewIngredient: AppDef.update("OpenedNewIngredient", ($, { index, name }) =>
    $.evolve({
      editorError: null,
      editor: editing((editor) => ({
        ...editor,
        lookup: null,
        suppressFocus: null,
        creating: blankCreating(index, name),
      })),
    }),
  ),
  CancelledNewIngredient: cancelledNewIngredient,
  UpdatedNewIngredientName: updatedNewIngredientName,
  UpdatedPackAmount: AppDef.update("UpdatedPackAmount", ($, { amount }) =>
    $.evolve({
      editor: editingCreating((c) => ({
        ...c,
        packAmount: amount,
        packLookup: null,
        packError: null,
      })),
    }),
  ),
  UpdatedPackUnit: updatedPackUnit,
  OpenedPackUnitLookup: AppDef.update("OpenedPackUnitLookup", ($, { active }) =>
    $.evolve({
      editor: editingCreating((c) => ({
        ...c,
        packLookup: { active, typed: c.packLookup?.typed ?? null },
      })),
    }),
  ),
  ClosedPackUnitLookup: AppDef.update("ClosedPackUnitLookup", ($) =>
    $.evolve({ editor: editingCreating((c) => ({ ...c, packLookup: null })) }),
  ),
  PickedPackUnit: AppDef.update("PickedPackUnit", ($, { unit }) =>
    $.evolve({
      editor: editingCreating((c) => ({
        ...c,
        packUnit: unit,
        packLookup: null,
        packError: null,
      })),
    }),
  ),
  ClickedAddPack: clickedAddPack,
  ClickedRemovePack: AppDef.update("ClickedRemovePack", ($, { index }) =>
    $.evolve({
      editor: editingCreating((c) => ({
        ...c,
        packs: Arr.remove(c.packs, index),
        packLookup: null,
        packError: null,
      })),
    }),
  ),
  PickedExistingFromNew: pickedExistingFromNew,
  SubmittedNewIngredient: submittedNewIngredient,
} as const;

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
  OpenedKitchen: AppDef.update("OpenedKitchen", ($) => {
    const { reviewing, needs } = kitchenNeeds(projection($.model.client.operations).kitchen);
    return $.evolve({
      ...freshKitchen,
      kitchen: "check",
      missing: reviewing ? Arr.map(needs, needKey) : [],
    });
  }),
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
    onSome: (dish) => {
      const editor = draftOf(dish);
      return $.evolve({ editor, savedRecipe: editor, editorError: null });
    },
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
  FocusedIngredientLookup: focusedIngredientLookup,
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
        suppressFocus: null,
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
        fresh: [],
        nextFresh: 1,
        creating: null,
        lookup: null,
        suppressFocus: null,
      },
      editorError: null,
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
  ...newIngredientUpdates,
  ...photoUpdates,
  SubmittedRecipe: submittedRecipe,
  CancelledRecipe: AppDef.update("CancelledRecipe", ($) => {
    const { picture, commands } = closingEditor($.model);
    const edit = recipeEdit($.model);
    return $.evolve({
      editor: null,
      savedRecipe: null,
      editorError: null,
      notice: edit.editorError ?? $.model.notice,
      picture,
    }).run(stopEditing(), ...commands, ...edit.commands);
  }),
  ClickedPlanRecipe: AppDef.update("ClickedPlanRecipe", ($, { recipe }) =>
    $.run(perform({ _tag: "Plan", recipe })),
  ),
  ClickedMultiplier: AppDef.update("ClickedMultiplier", ($, { recipe, batch, multiplier }) =>
    $.run(record({ kind: "plan", recipe, batch, multiplier })),
  ),
  ...kitchenUpdates,
  ClickedHomeOpenKitchen: AppDef.update("ClickedHomeOpenKitchen", ($) => {
    const { reviewing, needs } = kitchenNeeds(projection($.model.client.operations).kitchen);
    return $.evolve({
      ...freshKitchen,
      section: "plan",
      kitchen: "check",
      missing: reviewing ? Arr.map(needs, needKey) : [],
    });
  }),
  ClickedHomeStartRecipe: AppDef.update("ClickedHomeStartRecipe", ($) =>
    $.evolve({
      section: "plan",
      editor: {
        recipe: "",
        base: "",
        name: "",
        photo: "",
        preview: "",
        ingredients: [blank],
        fresh: [],
        nextFresh: 1,
        creating: null,
        lookup: null,
        suppressFocus: null,
      },
      editorError: null,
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
  ClickedReAdd: AppDef.update("ClickedReAdd", ($, { item, name, unit, amount }) => {
    const { picture, commands } = settling({ model: $.model, owns: isDraft });
    return $.evolve({
      section: "list",
      draft: {
        active: null,
        item,
        name,
        unit,
        amount: amountInput(amount),
        photo: "",
        preview: "",
      },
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
