import * as Arr from "effect/Array";
import * as Option from "effect/Option";

/** Weighed and poured units read in decimals and slide finely. Others are counted. */
export const measured = new Set(["mg", "g", "dkg", "kg", "ml", "cl", "dl", "l"]);
const counted = [1, 0.5, 0.25, 0.1];
const fine = [5, 2.5, 1];

/** Slider stops from nothing to the whole need. The last stop is always exactly the need. */
export const stockStops = (need: { readonly amount: number; readonly unit: string }) => {
  const divides = (least: number) => (size: number) => {
    const stops = need.amount / size;
    return stops >= least && Math.abs(stops - Math.round(stops)) < 1e-6;
  };
  const power = 10 ** Math.floor(Math.log10(need.amount / 10));
  const step = measured.has(need.unit)
    ? Arr.findFirst(
        Arr.map(fine, (nice) => nice * power),
        divides(10),
      )
    : Arr.findFirst(counted, divides(4));
  return Option.match(step, {
    onNone: () => 20,
    onSome: (size) => Math.min(100, Math.round(need.amount / size)),
  });
};

interface Need {
  readonly amount: number | null;
  readonly proposed: number | null;
  readonly current: number | null;
  readonly share: number | null;
  readonly item: string;
  readonly unit: string;
}
/** The list amount that stays when the recipe contribution is replaced. */
export const baseAmount = (need: Need) => Math.max(0, (need.current ?? 0) - (need.share ?? 0));

/** The recipe contribution offered by default: the proposal when reviewing, else the need. */
export const defaultShare = (need: Need) => {
  if (need.amount === null) return null;
  if (need.proposed !== null) return Math.max(0, need.proposed - baseAmount(need));
  return need.amount;
};

/** An unmeasured need and a plain count of the same item are separate rows. */
export const needKey = (need: Pick<Need, "item" | "unit" | "amount">) =>
  `${need.item}\u0000${need.unit}\u0000${need.amount === null ? "any" : "measured"}`;

/** What to buy for the recipes once the stock at home is used; null when unmeasured. */
export const remainder = (input: { readonly need: Need; readonly stock: number }) => {
  const share = defaultShare(input.need);
  return share === null ? null : Math.max(0, Number((share - input.stock).toFixed(9)));
};

/** Enough stock leaves nothing to record unless an earlier recipe contribution must shrink. */
export const toBuy = (input: { readonly need: Need; readonly stock: number }) =>
  remainder(input) !== 0 || (input.need.share ?? 0) > 0;
