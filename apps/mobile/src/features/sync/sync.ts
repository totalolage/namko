import * as Arr from "effect/Array";
import { choiceLabel } from "../../../../../packages/core/src/locale";
import { locale, t } from "../../locale";
import type { ClientState, Conflict, Intent, List } from "../core";

/** Only exceptional cases surface on the shopping list. */
export interface SyncView {
  readonly conflicts: readonly Conflict[];
  /** A closure of the previous trip recorded here that the server has not confirmed (S2). */
  readonly pendingClosure: boolean;
}

export const syncView =
  (state: ClientState) =>
  (list: Pick<List, "trip" | "conflicts">): SyncView => {
    // The journal mirror places pending operations after confirmed ones.
    const closedHere = Arr.some(
      Arr.takeRight(state.operations, state.pending),
      (op) =>
        op.kind === "finish" && op.trip === list.trip - 1 && op.membership === state.membership,
    );
    return {
      conflicts: list.conflicts,
      pendingClosure: closedHere && state.offline,
    };
  };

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
