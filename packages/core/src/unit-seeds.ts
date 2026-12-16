import * as Arr from "effect/Array";
import { formsOf } from "./unit-forms";

export interface Seed {
  readonly unit: string;
  readonly name: string;
  readonly base: string;
  readonly scale: number;
  /** Amounts show the unit symbol; otherwise the name is inflected. */
  readonly symbol: boolean;
  readonly detail: readonly string[];
}

const seed = (
  [unit, name, base, scale]: readonly [string, string, string, number],
  symbol: boolean,
  detail: readonly string[],
): Seed => ({ unit, name, base, scale, symbol, detail });

export const seeds: readonly Seed[] = [
  seed(["mg", "miligram", "g", 0.001], true, ["mg"]),
  seed(["g", "gram", "g", 1], true, ["g"]),
  seed(["kg", "kilogram", "g", 1000], true, ["kg"]),
  seed(["ml", "mililitr", "ml", 1], true, ["ml"]),
  seed(["dl", "decilitr", "ml", 100], true, ["dl"]),
  seed(["l", "litr", "ml", 1000], true, ["l"]),
  seed(["lžíce", "lžíce", "ml", 15], false, ["PL"]),
  seed(["lžička", "lžička", "ml", 5], false, ["ČL"]),
  seed(["ks", "kus", "ks", 1], true, ["ks", "kusy", "kusů"]),
];

/** Bases of physical measures. Links from them to other components are item-specific. */
export const anchors: ReadonlySet<string> = new Set(Arr.map(seeds, (s) => s.base));

export const seedOf: ReadonlyMap<string, Seed> = new Map(Arr.map(seeds, (s) => [s.unit, s]));

/** Every name, form and abbreviation that refers to a seeded unit. */
export const seedAlias: ReadonlyMap<string, string> = new Map(
  Arr.flatMap(seeds, (s) =>
    Arr.map(
      [s.unit, ...(formsOf(s.name) ?? [s.name]), ...s.detail],
      (alias) => [alias, s.unit] as const,
    ),
  ),
);
