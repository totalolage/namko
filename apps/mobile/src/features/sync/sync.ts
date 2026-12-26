import { choiceLabel } from "../../../../../packages/core/src/locale";
import { locale, t } from "../../locale";
import type { Conflict, Intent } from "../core";

/** Any active member can resolve. The first resolution the server accepts wins. */
export const resolveIntent =
  (choice: string) =>
  (conflict: Pick<Conflict, "id">): Intent => ({
    kind: "resolve",
    conflict: conflict.id,
    choice,
  });

/** What the settled conflict screen says: the server's first accepted answer stands (S8). */
export function settledMessage(chosen: string) {
  if (chosen === "")
    return t(
      "Rozhodnutí, které server přijal jako první, platí pro všechny.",
      "Для всіх діє рішення, яке сервер прийняв першим.",
    );
  const label = choiceLabel(locale(), chosen);
  return t(
    `Vaše volba: ${label}. Pokud někdo rozhodl dřív, platí jeho volba.`,
    `Ваш вибір: ${label}. Якщо хтось вирішив раніше, діє його вибір.`,
  );
}
