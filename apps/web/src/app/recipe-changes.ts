import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import {
  staleIngredient,
  unchosenIngredient,
} from "../../../../packages/core/src/ingredient-creation";
import { ingredientNamed } from "../../../../packages/core/src/ingredient-lookup";
import type { UnitCatalog } from "../../../../packages/core/src/unit-catalog";
import { unitKey } from "../../../../packages/core/src/unit-lookup";
import { t } from "../locale";
import { freshNameError } from "../new-ingredient";
import { type Projection, parseAmount, type Recipe } from "../present";
import { unitNamed } from "../units";
import type { Action, CommonPack, DraftIngredient, FreshIngredient, RecipeDraft } from "./messages";

/** A queued item photo travels with the intent only when one was chosen. */
export const withItemPhoto = (photo: string) => (photo === "" ? {} : { itemPhoto: photo });

const withCommonPacks = (packs: readonly CommonPack[]) =>
  packs.length === 0 ? {} : { commonPacks: packs };

export const invalidAmount = () =>
  t("Množství musí být nezáporné číslo.", "Кількість має бути невід’ємним числом.");

interface Parsed {
  readonly item: string;
  readonly name: string;
  readonly unit: string;
  readonly amount: number | null;
  readonly toTaste?: boolean;
  readonly itemPhoto?: string;
  readonly commonPacks?: readonly CommonPack[];
}

type Shop = Pick<Projection, "catalog" | "units">;

interface ParseContext extends Shop {
  readonly fresh: ReadonlyMap<string, FreshIngredient>;
  /** Staged items an earlier save already asked to create; they now resolve by name. */
  readonly sent: ReadonlySet<string>;
  readonly introduced: Set<string>;
}

type Result<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly error: string };

/** A line's amount as saved: to taste drops what was typed, and a unit needs an amount. */
const parseQuantity = (line: DraftIngredient, units: UnitCatalog) => {
  if (line.toTaste) return { unit: "", amount: null, toTaste: true };
  const amount = parseAmount(line.amount);
  if (amount === "invalid") return null;
  const typed = Str.trim(line.unit);
  return {
    unit: amount === null || unitKey(typed) === "" ? "" : (unitNamed(units)(typed) ?? typed),
    amount,
  };
};

type Quantity = NonNullable<ReturnType<typeof parseQuantity>>;

/** The first line creating a staged item carries its photo and common packs; later lines omit them. */
const freshExtras = (entry: FreshIngredient, introduced: Set<string>) => {
  if (introduced.has(entry.id)) return {};
  introduced.add(entry.id);
  return { ...withItemPhoto(entry.photo), ...withCommonPacks(entry.commonPacks) };
};

const parseFreshLine = (
  line: DraftIngredient,
  quantity: Quantity,
  context: ParseContext,
): Result<Parsed> => {
  const entry = context.fresh.get(line.item);
  if (entry === undefined) return { ok: false, error: staleIngredient(t)(Str.trim(line.name)) };
  const existing = ingredientNamed(entry.name)(context.catalog);
  if (context.sent.has(entry.id))
    return { ok: true, value: { item: existing ?? "", name: entry.name, ...quantity } };
  if (existing !== null)
    return {
      ok: false,
      error: freshNameError({
        kind: "existing",
        item: existing,
        name: context.catalog.get(existing) ?? entry.name,
        fresh: false,
      }),
    };
  return {
    ok: true,
    value: { item: "", name: entry.name, ...quantity, ...freshExtras(entry, context.introduced) },
  };
};

const parseLine = (line: DraftIngredient, context: ParseContext): Result<Parsed> => {
  const name = Str.trim(line.name);
  if (line.item === "") return { ok: false, error: unchosenIngredient(t)(name) };
  const quantity = parseQuantity(line, context.units);
  if (quantity === null) return { ok: false, error: invalidAmount() };
  if (line.fresh) return parseFreshLine(line, quantity, context);
  const known = context.catalog.get(line.item);
  if (known === undefined) return { ok: false, error: staleIngredient(t)(name) };
  return { ok: true, value: { item: line.item, name: known, ...quantity } };
};

/** Staged items referenced by a draft's lines: once that draft is sent, they are being created. */
export const sentFresh = (draft: RecipeDraft): ReadonlySet<string> =>
  new Set(
    Arr.map(
      Arr.filter(draft.ingredients, (line) => line.fresh),
      (line) => line.item,
    ),
  );

/** Every named line must name a chosen household item or a staged new one. */
export const parseIngredients =
  (draft: RecipeDraft) =>
  (shop: Shop & { readonly sent?: ReadonlySet<string> }): Result<Parsed[]> => {
    const context: ParseContext = {
      catalog: shop.catalog,
      units: shop.units,
      fresh: new Map(Arr.map(draft.fresh, (entry) => [entry.id, entry] as const)),
      sent: shop.sent ?? new Set(),
      introduced: new Set(),
    };
    const parsed: Parsed[] = [];
    for (const line of draft.ingredients) {
      if (Str.trim(line.name) === "") {
        if (line.replacing === true && draft.recipe !== "")
          return { ok: false, error: t("Vyberte surovinu.", "Виберіть інгредієнт.") };
        continue;
      }
      const checked = parseLine(line, context);
      if (!checked.ok) return checked;
      parsed.push(checked.value);
    }
    return { ok: true, value: parsed };
  };

/** The lines a sent draft saved, read the same way as when it was sent. */
const savedLines = (saved: RecipeDraft, shop: Shop) => {
  const parsed = parseIngredients(saved)({ ...shop, sent: sentFresh(saved) });
  return parsed.ok ? parsed.value : [];
};

const same = (a: readonly Parsed[], b: readonly Parsed[] | Recipe["ingredients"]) =>
  a.length === b.length &&
  Arr.every(a, (x, index) => {
    const y = b[index];
    return (
      y !== undefined &&
      x.item === y.item &&
      (x.item !== "" || x.name === y.name) &&
      x.unit === y.unit &&
      x.amount === y.amount &&
      (x.toTaste === true) === (y.toTaste === true)
    );
  });

type Save = Extract<Action, { _tag: "SaveRecipe" }>;

/** Re-resolve new names and advance the base only across compatible saves in the queue. */
export function rebaseRecipe(input: {
  readonly action: Save;
  readonly previous: RecipeDraft;
  readonly shop: Projection;
}): Save | null {
  const { action, previous, shop } = input;
  const current = Option.getOrUndefined(
    Arr.findFirst(shop.recipes, (r) => r.recipe === action.recipe),
  );
  if (current === undefined) return null;
  const before = savedLines(previous, shop);
  const nameSafe = action.name === null || current.name === Str.trim(previous.name);
  const linesSafe = action.ingredients === null || same(before, current.ingredients);
  const ingredients =
    action.ingredients === null
      ? null
      : Arr.map(action.ingredients, (line) =>
          line.item !== ""
            ? line
            : { ...line, item: ingredientNamed(line.name)(shop.catalog) ?? "" },
        );
  return { ...action, base: nameSafe && linesSafe ? current.base : action.base, ingredients };
}

const creates = (line: Parsed) => line.itemPhoto !== undefined || line.commonPacks !== undefined;

export function recipeChanges(input: {
  readonly editor: RecipeDraft;
  readonly savedRecipe: RecipeDraft;
  readonly shop: Projection;
  readonly ingredients: readonly Parsed[];
}): Save | null {
  const { editor, savedRecipe, shop, ingredients } = input;
  const renamed = Str.trim(editor.name) !== Str.trim(savedRecipe.name);
  const edited =
    !same(ingredients, savedLines(savedRecipe, shop)) || Arr.some(ingredients, creates);
  if (!(renamed || edited)) return null;
  return rebaseRecipe({
    previous: savedRecipe,
    shop,
    action: {
      _tag: "SaveRecipe",
      recipe: editor.recipe,
      base: savedRecipe.base,
      name: renamed ? Str.trim(editor.name) : null,
      photo: null,
      ingredients: edited ? ingredients : null,
    },
  });
}
