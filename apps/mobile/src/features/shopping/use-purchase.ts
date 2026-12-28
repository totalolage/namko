import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { router, useIsFocused } from "expo-router";
import { createContext, useContext, useState } from "react";
import { tactile } from "../../ui/haptics";
import type { Buy } from "../core";
import type { Checked, PurchaseChoice } from "./purchase";

type Purchase = PurchaseChoice["intent"];
export interface Point {
  readonly left: number;
  readonly top: number;
}
export interface Receipt {
  readonly purchase: string;
  readonly origin: Point | undefined;
}

export type RecordPurchase = (intent: Purchase, origin?: Point) => void;
export const Record = createContext<RecordPurchase>(() => undefined);
export const Latest = createContext<Receipt | undefined>(undefined);
export const useRecordPurchase = () => useContext(Record);

export function usePurchaseForm() {
  const record = useRecordPurchase();
  const [error, setError] = useState("");
  const submit = (result: Checked<Purchase>) => {
    if (!result.ok) return setError(result.error);
    record(result.value);
    tactile(router.back)();
  };
  return { error, submit };
}

export function useLatestPurchase(basket: readonly Buy[]) {
  const receipt = useContext(Latest);
  const focused = useIsFocused();
  if (!focused || receipt === undefined) return;
  const buy = Option.getOrUndefined(
    Arr.findFirst(basket, (entry) => entry.purchase === receipt.purchase),
  );
  return buy === undefined ? undefined : { buy, origin: receipt.origin };
}
