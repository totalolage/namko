import * as Arr from "effect/Array";
import * as Str from "effect/String";
import {
  checkIngredientName,
  ingredientNameMessage,
} from "../../../../../packages/core/src/ingredient-creation";
import { ingredientLookup } from "../../../../../packages/core/src/ingredient-lookup";
import { locale, t } from "../../locale";
import type { MenuOption } from "../../ui/select";
import type { Intent } from "../core";
import type { Checked } from "../shopping/purchase";
import type { Photo } from "./photo";

/**
 * A household item created in the recipe editor. It stays in the draft, under an id chosen when
 * it was created, until the recipe saves; then its photo rides on its first line.
 */
export interface FreshItem {
  readonly item: string;
  readonly name: string;
  readonly photo: Photo | undefined;
}

/** An ingredient the search found: a household item, or one created in this draft. */
export interface IngredientMatch {
  readonly item: string;
  readonly name: string;
  readonly fresh: boolean;
}

/** Household items and items created in this draft, by id. */
const known = (catalog: ReadonlyMap<string, string>, fresh: readonly FreshItem[]) =>
  new Map([...catalog, ...Arr.map(fresh, (f) => [f.item, f.name] as const)]);

/**
 * Up to five items matching a search, ignoring case and accents, and the typed name to create
 * only when no household or draft item already has it.
 */
export const ingredientSuggestions = (input: {
  readonly query: string;
  readonly catalog: ReadonlyMap<string, string>;
  readonly fresh: readonly FreshItem[];
  readonly aliases?: ReadonlyMap<string, readonly string[]> | undefined;
}) => {
  const created = new Set(Arr.map(input.fresh, (f) => f.item));
  const { matches, create } = ingredientLookup({
    text: input.query,
    locale: locale(),
    aliases: input.aliases,
  })(known(input.catalog, input.fresh));
  return {
    matches: Arr.map(
      Arr.take(matches, 5),
      ({ item, name }): IngredientMatch => ({ item, name, fresh: created.has(item) }),
    ),
    create: create ?? undefined,
  };
};

/** Matching household and draft items, then creating the typed name in a sheet. */
export function nameSuggestions(input: {
  readonly matches: readonly IngredientMatch[];
  readonly create: string | undefined;
  readonly choose: (match: IngredientMatch) => void;
  readonly createNew: (name: string) => void;
}): readonly MenuOption[] {
  const found = Arr.map(
    input.matches,
    (match): MenuOption => ({
      key: match.item,
      title: match.name,
      detail: match.fresh ? t("Nová", "Новий") : "",
      onPress: () => input.choose(match),
    }),
  );
  const { create } = input;
  if (create === undefined) return found;
  return [
    ...found,
    {
      key: "\u0000add",
      title: t(`+ Nová surovina „${create}“`, `+ Новий інгредієнт «${create}»`),
      add: true,
      onPress: () => input.createNew(create),
    },
  ];
}

export const freshName = (input: {
  readonly catalog: ReadonlyMap<string, string>;
  readonly fresh: readonly FreshItem[];
}) => checkIngredientName(known(input.catalog, input.fresh));

export const freshNameMessage = ingredientNameMessage(t);

/**
 * Everything typed in the new ingredient sheet. It lives above the photo choices, which replace
 * the form while open, so nothing typed is lost by choosing a photo.
 */
export interface SheetDraft {
  readonly name: string;
  readonly photo: Photo | undefined;
  readonly error: string;
  /** A photo is being taken, picked or made for the current name. */
  readonly busy: boolean;
}

export const sheetDraft = (query: string): SheetDraft => ({
  name: Str.trim(query),
  photo: undefined,
  error: "",
  busy: false,
});

export const editSheetDraft = (initial: PantryItemBaseline): SheetDraft => ({
  name: initial.name,
  photo: undefined,
  error: "",
  busy: false,
});

const otherItems = (catalog: ReadonlyMap<string, string>, item: string) =>
  new Map(Arr.filter([...catalog], ([id]) => id !== item));

/** Checks an edited household item's name against every other household item. */
export const editItemName = (input: {
  readonly item: string;
  readonly catalog: ReadonlyMap<string, string>;
}) => checkIngredientName(otherItems(input.catalog, input.item));

export type SheetChange =
  | { readonly kind: "name"; readonly name: string }
  | { readonly kind: "photo"; readonly photo: Photo }
  | { readonly kind: "busy"; readonly busy: boolean }
  | { readonly kind: "error"; readonly error: string };

/** A photo being made belongs to the name it was asked for, so the name waits for it. */
export const changeSheet =
  (change: SheetChange) =>
  (draft: SheetDraft): SheetDraft => {
    switch (change.kind) {
      case "name":
        return draft.busy ? draft : { ...draft, name: change.name };
      case "photo":
        return { ...draft, photo: change.photo };
      case "busy":
        return draft.busy === change.busy ? draft : { ...draft, busy: change.busy };
      case "error":
        return { ...draft, error: change.error };
    }
  };

/** The item Create stages, or why it cannot yet. */
export const sheetItem =
  (context: {
    readonly catalog: ReadonlyMap<string, string>;
    readonly fresh: readonly FreshItem[];
  }) =>
  (draft: SheetDraft): Checked<Omit<FreshItem, "item">> => {
    if (draft.busy)
      return {
        ok: false,
        error: t("Počkejte, než bude fotka hotová.", "Зачекайте, доки фото буде готове."),
      };
    const check = freshName(context)(draft.name);
    if (check.kind !== "ok") return { ok: false, error: freshNameMessage(check) };
    return { ok: true, value: { name: check.name, photo: draft.photo } };
  };

export interface PantryItemBaseline {
  readonly name: string;
}

export interface PantryItemContext {
  readonly item: string;
  readonly baseline: PantryItemBaseline;
  readonly catalog: ReadonlyMap<string, string>;
}

/**
 * Validates an edited household item and produces an intent only when its name changed.
 * Uses `photoOnly: true` so shopping quantities stay untouched.
 */
export const pantryItemIntents =
  (context: PantryItemContext) =>
  (draft: SheetDraft): Checked<readonly Intent[]> => {
    if (draft.busy)
      return {
        ok: false,
        error: t("Počkejte, než bude fotka hotová.", "Зачекайте, доки фото буде готове."),
      };
    const check = editItemName(context)(draft.name);
    if (check.kind !== "ok") return { ok: false, error: freshNameMessage(check) };
    if (check.name === context.baseline.name) return { ok: true, value: [] };
    return {
      ok: true,
      value: [
        {
          kind: "set",
          item: context.item,
          unit: "",
          amount: null,
          photoOnly: true,
          name: check.name,
        },
      ],
    };
  };
