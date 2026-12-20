import * as Fn from "effect/Function";
import type { Buy } from "./history";
import { packUnit } from "./operations";

export interface PackSize {
  readonly amount: number;
  readonly unit: string;
}

function known(purchases: readonly Buy[], item: string): readonly PackSize[] {
  const seen = new Set<string>();
  const sizes: PackSize[] = [];
  for (let index = purchases.length - 1; index >= 0; index--) {
    const buy = purchases[index];
    if (buy?.item !== item || buy.unit !== packUnit || buy.pack === undefined) continue;
    const key = `${buy.pack.amount} ${buy.pack.unit}`;
    if (seen.has(key)) continue;
    seen.add(key);
    sizes.push({ amount: buy.pack.amount, unit: buy.pack.unit });
  }
  return sizes;
}

/** Pack contents from active pack purchases of an item, most recent first, each size once. */
export const knownPackSizes: {
  (item: string): (purchases: readonly Buy[]) => readonly PackSize[];
  (purchases: readonly Buy[], item: string): readonly PackSize[];
} = Fn.dual(2, known);
