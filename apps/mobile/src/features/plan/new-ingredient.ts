import * as Arr from "effect/Array";
import * as Str from "effect/String";
import {
  appendPack,
  checkIngredientName,
  hasPendingPack,
  ingredientNameMessage,
} from "../../../../../packages/core/src/ingredient-creation";
import { ingredientLookup } from "../../../../../packages/core/src/ingredient-lookup";
import { locale, t } from "../../locale";
import type { MenuOption } from "../../ui/select";
import type { Intent } from "../core";
import type { Checked } from "../shopping/purchase";
import { newUnits, resolveUnit } from "../units/units";
import type { Photo } from "./photo";

type RecipeLine = NonNullable<Extract<Intent, { kind: "recipe" }>["ingredients"]>[number];

/** A package size the household usually buys an item in. */
export type CommonPack = NonNullable<RecipeLine["commonPacks"]>[number];

/**
 * A household item created in the recipe editor. It stays in the draft, under an id chosen when
 * it was created, until the recipe saves; then its photo and packs ride on its first line.
 */
export interface FreshItem {
  readonly item: string;
  readonly name: string;
  readonly photo: Photo | undefined;
  readonly packs: readonly CommonPack[];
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
 * Adds a pack typed as an amount and a unit. The amount is positive, the unit names a household
 * term or a new one, and a size already listed is refused.
 */
export const withPack = (input: {
  readonly amount: string;
  readonly unit: string;
  readonly units: readonly string[];
}) => appendPack(t)({ amount: input.amount, unit: resolveUnit(input.units)(input.unit) });

export const withoutPack =
  (index: number) =>
  (packs: readonly CommonPack[]): readonly CommonPack[] =>
    Arr.filter(packs, (_, at) => at !== index);

/** A pack size typed but not yet added. */
export interface PackDraft {
  readonly amount: string;
  readonly unit: string;
}

export const emptyPack: PackDraft = { amount: "", unit: "" };

/** Creating keeps a typed but unadded size: it is checked and included, never dropped. */
export const withPendingPack =
  (input: PackDraft & { readonly units: readonly string[] }) =>
  (packs: readonly CommonPack[]): Checked<readonly CommonPack[]> =>
    !hasPendingPack(input) ? { ok: true, value: packs } : withPack(input)(packs);

/**
 * Everything typed in the new ingredient sheet. It lives above the photo choices, which replace
 * the form while open, so nothing typed is lost by choosing a photo.
 */
export interface SheetDraft {
  readonly name: string;
  readonly photo: Photo | undefined;
  readonly packs: readonly CommonPack[];
  readonly pack: PackDraft;
  readonly error: string;
  /** A photo is being taken, picked or made for the current name. */
  readonly busy: boolean;
}

export const sheetDraft = (query: string): SheetDraft => ({
  name: Str.trim(query),
  photo: undefined,
  packs: [],
  pack: emptyPack,
  error: "",
  busy: false,
});

export const editSheetDraft = (initial: PantryItemBaseline): SheetDraft => ({
  name: initial.name,
  photo: undefined,
  packs: initial.packs,
  pack: emptyPack,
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
  | { readonly kind: "pack"; readonly pack: Partial<PackDraft> }
  | { readonly kind: "add"; readonly units: readonly string[] }
  | { readonly kind: "remove"; readonly index: number }
  | { readonly kind: "error"; readonly error: string };

const addPack = (draft: SheetDraft, units: readonly string[]): SheetDraft => {
  const next = withPack({ ...draft.pack, units })(draft.packs);
  return next.ok
    ? { ...draft, packs: next.value, pack: emptyPack, error: "" }
    : { ...draft, error: next.error };
};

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
      case "pack":
        return { ...draft, pack: { ...draft.pack, ...change.pack } };
      case "add":
        return addPack(draft, change.units);
      case "remove":
        return { ...draft, packs: withoutPack(change.index)(draft.packs) };
      case "error":
        return { ...draft, error: change.error };
    }
  };

/** The item Create stages, with a typed but unadded size included, or why it cannot yet. */
export const sheetItem =
  (context: {
    readonly catalog: ReadonlyMap<string, string>;
    readonly fresh: readonly FreshItem[];
    readonly units: readonly string[];
  }) =>
  (draft: SheetDraft): Checked<Omit<FreshItem, "item">> => {
    if (draft.busy)
      return {
        ok: false,
        error: t("Počkejte, než bude fotka hotová.", "Зачекайте, доки фото буде готове."),
      };
    const check = freshName(context)(draft.name);
    if (check.kind !== "ok") return { ok: false, error: freshNameMessage(check) };
    const packs = withPendingPack({ ...draft.pack, units: context.units })(draft.packs);
    if (!packs.ok) return packs;
    return { ok: true, value: { name: check.name, photo: draft.photo, packs: packs.value } };
  };

export interface PantryItemBaseline {
  readonly name: string;
  readonly packs: readonly CommonPack[];
}

export interface PantryItemContext {
  readonly item: string;
  readonly baseline: PantryItemBaseline;
  readonly catalog: ReadonlyMap<string, string>;
  readonly units: readonly string[];
}

type SetIntent = Extract<Intent, { kind: "set" }>;

const samePacks = (a: readonly CommonPack[], b: readonly CommonPack[]) =>
  a.length === b.length &&
  Arr.every(Arr.zip(a, b), ([x, y]) => x.amount === y.amount && x.unit === y.unit);

function buildPantrySet(input: {
  readonly item: string;
  readonly name: string | undefined;
  readonly packs: readonly CommonPack[] | undefined;
}): SetIntent {
  const base: SetIntent = {
    kind: "set",
    item: input.item,
    unit: "",
    amount: null,
    photoOnly: true,
  };
  const named = input.name === undefined ? base : { ...base, name: input.name };
  return input.packs === undefined ? named : { ...named, commonPacks: input.packs };
}

function validatePantryDraft(
  context: PantryItemContext,
  draft: SheetDraft,
): Checked<PantryItemBaseline> {
  if (draft.busy)
    return {
      ok: false,
      error: t("Počkejte, než bude fotka hotová.", "Зачекайте, доки фото буде готове."),
    };
  const check = editItemName(context)(draft.name);
  if (check.kind !== "ok") return { ok: false, error: freshNameMessage(check) };
  const pending = withPendingPack({ ...draft.pack, units: context.units })(draft.packs);
  if (!pending.ok) return pending;
  const resolve = resolveUnit(context.units);
  const packs = Arr.map(pending.value, (pack) => ({ ...pack, unit: resolve(pack.unit) }));
  return { ok: true, value: { name: check.name, packs } };
}

/**
 * Validates an edited household item and produces only the intents that changed.
 * Uses `photoOnly: true` so shopping quantities stay untouched.
 */
export const pantryItemIntents =
  (context: PantryItemContext) =>
  (draft: SheetDraft): Checked<readonly Intent[]> => {
    const validated = validatePantryDraft(context, draft);
    if (!validated.ok) return validated;
    const { baseline } = context;
    const name = validated.value.name === baseline.name ? undefined : validated.value.name;
    const commonPacks = samePacks(validated.value.packs, baseline.packs)
      ? undefined
      : validated.value.packs;
    if (name === undefined && commonPacks === undefined) return { ok: true, value: [] };
    const addedUnits =
      commonPacks === undefined
        ? []
        : newUnits(context.units)(Arr.map(commonPacks, (pack) => pack.unit));
    return {
      ok: true,
      value: [...addedUnits, buildPantrySet({ item: context.item, name, packs: commonPacks })],
    };
  };
