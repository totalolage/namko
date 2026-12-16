import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Str from "effect/String";
import type { Locale } from "./locale";

/** Lowercases and strips diacritics so "mle" finds "Mléko". */
export const searchKey = (text: string) =>
  Str.toLowerCase(Str.replace(/\p{Diacritic}/gu, "")(Str.normalize("NFD")(Str.trim(text))));

export const sameName = (names: { readonly before: string; readonly after: string }) =>
  searchKey(names.before) === searchKey(names.after);

type Catalog = ReadonlyMap<string, string>;
interface Match {
  readonly item: string;
  readonly name: string;
}

export const ingredientNamed = (text: string) => (catalog: Catalog) => {
  const key = searchKey(text);
  for (const [item, name] of catalog) if (searchKey(name) === key) return item;
  return null;
};

const collators = { cs: new Intl.Collator("cs"), uk: new Intl.Collator("uk") };

/** Keep exact names ahead of partial matches even when the screen limits its suggestions. */
export const ingredientLookup =
  ({ text, locale }: { readonly text: string; readonly locale: Locale }) =>
  (catalog: Catalog) => {
    const key = searchKey(text);
    const exact: Match[] = [];
    const prefixes: Match[] = [];
    const other: Match[] = [];
    for (const [item, name] of catalog) {
      const candidate = searchKey(name);
      if (!Str.includes(key)(candidate)) continue;
      const group = candidate === key ? exact : Str.startsWith(key)(candidate) ? prefixes : other;
      group.push({ item, name });
    }
    const byName = (a: Match, b: Match) =>
      Order.Number(collators[locale].compare(a.name, b.name), 0);
    return {
      matches: [...exact, ...Arr.sort(prefixes, byName), ...Arr.sort(other, byName)],
      create: key !== "" && exact.length === 0 ? Str.trim(text) : null,
    };
  };
