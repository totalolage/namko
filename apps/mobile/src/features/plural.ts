import { t } from "../locale";
import { formatNumber } from "./format";

/** The words for one, a few and many. */
type Forms = readonly [one: string, few: string, many: string];

interface Counted {
  readonly count: number;
  readonly cs: Forms;
  readonly uk: Forms;
}

function csForm({ count, cs }: Counted): string {
  if (count === 1) return cs[0];
  return count >= 2 && count <= 4 ? cs[1] : cs[2];
}

function ukForm({ count, uk }: Counted): string {
  const mod100 = count % 100;
  const mod10 = count % 10;
  if (mod10 === 1 && mod100 !== 11) return uk[0];
  return mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? uk[1] : uk[2];
}

/** A count with the noun form its language uses for that number. */
export const counted = (input: Counted): string =>
  `${formatNumber(input.count)} ${t(csForm(input), ukForm(input))}`;
