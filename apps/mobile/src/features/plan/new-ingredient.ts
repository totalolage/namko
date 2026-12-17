import * as Arr from "effect/Array";
import * as Str from "effect/String";
import {
  ingredientLookup,
  ingredientNamed,
  searchKey,
} from "../../../../../packages/core/src/ingredient-lookup";
import { locale, t } from "../../locale";
import type { MenuOption } from "../../ui/select";
import type { Intent } from "../core";
import { amountValue } from "../format";
import type { Checked } from "../shopping/purchase";
import { resolveUnit } from "../units/units";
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

const maxName = 256;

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
}) => {
  const created = new Set(Arr.map(input.fresh, (f) => f.item));
  const { matches, create } = ingredientLookup({ text: input.query, locale: locale() })(
    known(input.catalog, input.fresh),
  );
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

/** Why a new ingredient's name cannot be created as typed. */
export type FreshNameCheck =
  | { readonly kind: "ok"; readonly name: string }
  | { readonly kind: "empty" }
  | { readonly kind: "long" }
  | { readonly kind: "existing"; readonly item: string; readonly name: string };

/** A new name must be unique among household and draft items, ignoring case and accents. */
export const freshName =
  (input: {
    readonly catalog: ReadonlyMap<string, string>;
    readonly fresh: readonly FreshItem[];
  }) =>
  (text: string): FreshNameCheck => {
    const name = Str.trim(text);
    if (name === "") return { kind: "empty" };
    if (name.length > maxName) return { kind: "long" };
    const items = known(input.catalog, input.fresh);
    const item = ingredientNamed(name)(items);
    return item === null
      ? { kind: "ok", name }
      : { kind: "existing", item, name: items.get(item) ?? name };
  };

export const freshNameMessage = (check: FreshNameCheck) => {
  switch (check.kind) {
    case "ok":
      return "";
    case "empty":
      return t("Zadejte název suroviny.", "Введіть назву інгредієнта.");
    case "long":
      return t("Název může mít nejvýš 256 znaků.", "Назва може мати щонайбільше 256 символів.");
    case "existing":
      return t(`„${check.name}“ už v domácnosti je.`, `«${check.name}» вже є в домівці.`);
  }
};

const packKey = (pack: CommonPack) => `${pack.amount}\u0000${searchKey(pack.unit)}`;

/**
 * Adds a pack typed as an amount and a unit. The amount is positive, the unit names a household
 * term or a new one, and a size already listed is refused.
 */
export const withPack =
  (input: { readonly amount: string; readonly unit: string; readonly units: readonly string[] }) =>
  (packs: readonly CommonPack[]): Checked<readonly CommonPack[]> => {
    const amount = amountValue(input.amount);
    if (amount === null || amount <= 0)
      return {
        ok: false,
        error: t(
          "Velikost balení musí být kladné číslo.",
          "Розмір упаковки має бути додатним числом.",
        ),
      };
    const unit = resolveUnit(input.units)(input.unit);
    if (unit === "" || unit.length > maxName)
      return {
        ok: false,
        error: t("Zadejte jednotku balení.", "Введіть одиницю упаковки."),
      };
    const pack = { amount, unit };
    if (Arr.some(packs, (p) => packKey(p) === packKey(pack)))
      return {
        ok: false,
        error: t("Toto balení už je v seznamu.", "Ця упаковка вже є у списку."),
      };
    return { ok: true, value: [...packs, pack] };
  };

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
    Str.trim(input.amount) === "" && Str.trim(input.unit) === ""
      ? { ok: true, value: packs }
      : withPack(input)(packs);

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
