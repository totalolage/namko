import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Str from "effect/String";
import type { Locale } from "./locale";

/** Lowercases and strips diacritics so "mle" finds "Mléko". */
export const searchKey = (text: string) =>
  Str.toLowerCase(Str.replace(/\p{Diacritic}/gu, "")(Str.normalize("NFD")(Str.trim(text))));

export const sameName = (names: { readonly before: string; readonly after: string }) =>
  searchKey(names.before) === searchKey(names.after);

type Catalog = ReadonlyMap<string, string>;
type Aliases = ReadonlyMap<string, readonly string[]>;
interface Match {
  readonly item: string;
  readonly name: string;
}

const candidateKeys = (name: string, extra: readonly string[] | undefined): readonly string[] =>
  extra === undefined ? [searchKey(name)] : Arr.map([name, ...extra], (value) => searchKey(value));

export const ingredientNamed =
  (input: string | { readonly text: string; readonly aliases?: Aliases | undefined }) =>
  (catalog: Catalog) => {
    const text = Predicate.isString(input) ? input : input.text;
    const aliases = Predicate.isString(input) ? undefined : input.aliases;
    const key = searchKey(text);
    for (const [item, name] of catalog) {
      if (Arr.some(candidateKeys(name, aliases?.get(item)), (candidate) => candidate === key))
        return item;
    }
    return null;
  };

const collators = { cs: new Intl.Collator("cs"), uk: new Intl.Collator("uk") };

/** Keep exact names ahead of partial matches even when the screen limits its suggestions. */
export const ingredientLookup =
  ({
    text,
    locale,
    aliases,
  }: {
    readonly text: string;
    readonly locale: Locale;
    readonly aliases?: Aliases | undefined;
  }) =>
  (catalog: Catalog) => {
    const key = searchKey(text);
    const exact: Match[] = [];
    const prefixes: Match[] = [];
    const other: Match[] = [];
    for (const [item, name] of catalog) {
      const keys = candidateKeys(name, aliases?.get(item));
      if (!Arr.some(keys, (candidate) => Str.includes(key)(candidate))) continue;
      const group = Arr.some(keys, (candidate) => candidate === key)
        ? exact
        : Arr.some(keys, (candidate: string) => Str.startsWith(key)(candidate))
          ? prefixes
          : other;
      group.push({ item, name });
    }
    const byName = (a: Match, b: Match) =>
      Order.Number(collators[locale].compare(a.name, b.name), 0);
    return {
      matches: [...exact, ...Arr.sort(prefixes, byName), ...Arr.sort(other, byName)],
      create: key !== "" && exact.length === 0 ? Str.trim(text) : null,
    };
  };

const draftPrefix = "\u0000";

/**
 * Matches household items plus distinct new names typed on other rows of the same recipe.
 * Catalog items keep their id; draft-only names return `item: ""`.
 */
export const recipeIngredientMatches =
  ({
    text,
    locale,
    aliases,
    draftNames = [],
  }: {
    readonly text: string;
    readonly locale: Locale;
    readonly aliases?: Aliases | undefined;
    readonly draftNames?: readonly string[];
  }) =>
  (catalog: Catalog): readonly Match[] => {
    const combined = new Map<string, string>(catalog);
    const seen = new Set<string>();
    for (const [item, name] of catalog) {
      for (const key of candidateKeys(name, aliases?.get(item))) seen.add(key);
    }
    for (const raw of draftNames) {
      const trimmed = Str.trim(raw);
      const key = searchKey(trimmed);
      if (key === "" || seen.has(key)) continue;
      seen.add(key);
      combined.set(`${draftPrefix}${key}`, trimmed);
    }
    return Arr.map(
      ingredientLookup({ text, locale, aliases })(combined).matches,
      ({ item, name }) => ({
        item: Str.startsWith(draftPrefix)(item) ? "" : item,
        name,
      }),
    );
  };
