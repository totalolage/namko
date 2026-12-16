import type { UnitLink } from "./unit-catalog";
import { hasForm } from "./unit-forms";

/** Illustrate both spellings in the same order even when the plural was selected first. */
export function equalUnitPreview(input: {
  readonly link: UnitLink;
  readonly quantity: (value: { amount: number; unit: string }) => string;
  readonly number: (amount: number) => string;
  readonly t: (cs: string, uk: string) => string;
}) {
  const { link, quantity, number, t } = input;
  const { from, to } = link;
  const [one, other] = hasForm(to, from) ? [to, from] : [from, to];
  const ratio = `${number(link.fromAmount)} : ${number(link.toAmount)}`;
  return {
    title: t(`Poměr ${ratio}`, `Співвідношення ${ratio}`),
    text: `${quantity({ amount: 1, unit: one })} + ${quantity({ amount: 2, unit: other })} = ${quantity({ amount: 3, unit: one })}`,
    hint: t(
      "Množství se sečtou jen u stejné suroviny.",
      "Кількості додаються лише для того самого інгредієнта.",
    ),
  };
}
