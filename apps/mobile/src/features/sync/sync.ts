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
  (list: Pick<List, "conflicts">): SyncView => ({
    conflicts: list.conflicts,
    pendingClosure: state.deferredClosure,
  });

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

/** Only unresolved decisions and failed saves can change the list layout. */
export function listStatus(input: {
  readonly view: { readonly empty: boolean; readonly everythingBought: boolean };
  readonly sync: Pick<SyncView, "conflicts">;
  readonly failed: boolean;
  readonly purchases: number;
}) {
  const { view, sync, failed, purchases } = input;
  const conflict = sync.conflicts.length > 0;
  return {
    empty: view.empty && !conflict && !failed && purchases === 0,
    showConflict: view.everythingBought && conflict,
    showFailure: view.everythingBought && failed,
    conflict,
    failed,
  };
}
