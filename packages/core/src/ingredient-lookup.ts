import * as Str from "effect/String";

/** Lowercases and strips diacritics so "mle" finds "Mléko". */
export const searchKey = (text: string) =>
  Str.toLowerCase(Str.replace(/\p{Diacritic}/gu, "")(Str.normalize("NFD")(Str.trim(text))));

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

/** Keep exact names ahead of partial matches even when the screen limits its suggestions. */
export const ingredientLookup = (text: string) => (catalog: Catalog) => {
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
  return {
    matches: [...exact, ...prefixes, ...other],
    create: key !== "" && exact.length === 0 ? Str.trim(text) : null,
  };
};
