import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { searchKey } from "./ingredient-lookup";
import { formsOf } from "./unit-forms";
import { seedOf } from "./unit-seeds";

/** A spelling or abbreviation can identify a unit without adding another catalog entry. */
export const aliases = (unit: string) => {
  const seed = seedOf.get(unit);
  const name = seed?.name ?? unit;
  return [name, ...(formsOf(name) ?? []), ...(seed?.detail ?? [])];
};

/** Preserve explicit household entries even when they also spell another unit's plural. */
export const namedUnit = (names: readonly string[]) => (text: string) => {
  const typed = Str.trim(text);
  const key = searchKey(text);
  if (key === "") return null;
  const tests: ReadonlyArray<(unit: string) => boolean> = [
    (unit) => unit === typed,
    (unit) => aliases(unit).includes(typed),
    (unit) => searchKey(unit) === key,
    (unit) => Arr.some(aliases(unit), (alias) => searchKey(alias) === key),
  ];
  for (const test of tests) {
    const found = Arr.findFirst(names, test);
    if (Option.isSome(found)) return found.value;
  }
  return null;
};
