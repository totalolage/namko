import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { createContext, type Dispatch, useContext, useState } from "react";
import type { RecipePick } from "../core";
import { changePicks } from "./plan";

export const Picks = createContext<{
  readonly picks: readonly RecipePick[];
  readonly dispatch: Dispatch<Parameters<typeof changePicks>[0]>;
}>({ picks: [], dispatch: () => undefined });

/** Lives across recipe and kitchen routes, and resets when the membership changes. */
export function useCookbookPicks() {
  const [picks, setPicks] = useState<readonly RecipePick[]>([]);
  return {
    picks,
    dispatch: (change: Parameters<typeof changePicks>[0]) => setPicks(changePicks(change)),
  };
}

export const usePicks = () => useContext(Picks);

export function usePick(recipe: string) {
  const { picks, dispatch } = usePicks();
  const pick = Option.getOrUndefined(Arr.findFirst(picks, (entry) => entry.recipe === recipe));
  return {
    multiplier: pick?.multiplier ?? 0,
    change: (quantity: "more" | "less" | number) => dispatch({ recipe, quantity }),
  };
}
