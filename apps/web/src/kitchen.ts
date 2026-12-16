import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { measured } from "../../../packages/core/src/stock";
import type { UnitCatalog } from "../../../packages/core/src/unit-catalog";
import { amountText, defaultShare, type Need, numberText, type Quantity, rowKey } from "./present";

const rounded = (value: number) => Number(value.toFixed(9));

/** An unmeasured need and a plain count of the same item are separate rows. */
export const needKey = (need: Pick<Need, "item" | "unit" | "amount">) =>
  `${rowKey(need)}\u0000${need.amount === null ? "any" : "measured"}`;

/**
 * The needs a kitchen check asks about. A changed plan asks only about affected needs. A need the
 * plan dropped asks for nothing once that was confirmed.
 */
export const kitchenNeeds = (kitchen: readonly Need[]) => {
  const changed = Arr.filter(kitchen, (need) => need.changed);
  return changed.length > 0
    ? { reviewing: true, needs: changed }
    : { reviewing: false, needs: Arr.filter(kitchen, (need) => need.amount !== 0) };
};

/** What to buy for the recipes once the stock at home is used; null when unmeasured. */
export const remainder = (input: { readonly need: Need; readonly stock: number }) => {
  const share = defaultShare(input.need);
  return share === null ? null : Math.max(0, rounded(share - input.stock));
};

/** The stock a slider value stands for. Rounded steps still end on exactly the whole need. */
export const stockAt = (input: {
  readonly value: number;
  readonly amount: number;
  readonly stops: number;
}) => {
  const stop = Math.round((input.value / input.amount) * input.stops);
  return stop >= input.stops ? input.amount : rounded((input.amount * stop) / input.stops);
};

/** The slider step, rounded down so the last stop never passes the need. */
export const stockStep = (input: { readonly amount: number; readonly stops: number }) => {
  const step = input.amount / input.stops;
  const short = Number(step.toPrecision(9));
  return short * input.stops <= input.amount ? short : step * (1 - 1e-9);
};

/** Enough stock leaves nothing to record unless an earlier recipe contribution must shrink. */
export const toBuy = (input: { readonly need: Need; readonly stock: number }) =>
  remainder(input) !== 0 || (input.need.share ?? 0) > 0;

const fractions = new Map([
  [0.25, "¼"],
  [0.5, "½"],
  [0.75, "¾"],
]);

/** Counted stock reads in household fractions: ½ konzervy, 1½ konzervy. */
export const stockText = (units: UnitCatalog) => (quantity: Quantity & { amount: number }) => {
  const text = amountText(units)(quantity);
  const whole = Math.floor(quantity.amount);
  const fraction = fractions.get(rounded(quantity.amount - whole));
  if (fraction === undefined || measured.has(quantity.unit)) return text;
  const number = numberText(quantity.amount);
  return `${whole === 0 ? "" : numberText(whole)}${fraction}${Str.slice(number.length)(text)}`;
};
