import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { kitchenNeeds } from "../../../packages/core/src/list";
import { measured, needKey } from "../../../packages/core/src/stock";
import type { UnitCatalog } from "../../../packages/core/src/unit-catalog";
import type { AppModel } from "./app/model";
import { amountText, type Need, numberText, type Projection, type Quantity } from "./present";

const rounded = (value: number) => Number(value.toFixed(9));

export const remainder = ({ need, stock }: { readonly need: Need; readonly stock: number }) =>
  need.amount === null ? null : Math.max(0, rounded(need.amount - stock));

export const kitchenSelection = ({
  model,
  shop,
}: {
  readonly model: AppModel;
  readonly shop: Projection;
}) => {
  const needs = Arr.filter(kitchenNeeds(model.cookbookPicks, shop), (need) => need.amount !== 0);
  const chosen = Arr.filter(needs, (need) => {
    const key = needKey(need);
    return model.missing.includes(key) && remainder({ need, stock: model.stock[key] ?? 0 }) !== 0;
  });
  return { needs, chosen };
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

export { needKey } from "../../../packages/core/src/stock";
