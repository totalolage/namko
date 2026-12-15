import * as Arr from "effect/Array";
import { choiceLabel } from "../../../../../packages/core/src/locale";
import { locale, t } from "../../locale";
import type { ClientState, Conflict, Intent, List } from "../core";

/** Connection and review status shown on the list and in sync review (S1–S3). */
export interface SyncView {
  readonly offline: boolean;
  readonly pending: number;
  readonly conflicts: readonly Conflict[];
  /** A closure of the previous trip recorded here that the server has not confirmed (S2). */
  readonly pendingClosure: boolean;
}

export const syncView =
  (state: ClientState) =>
  (list: Pick<List, "trip" | "conflicts">): SyncView => {
    const closedHere = Arr.some(
      state.operations,
      (op) =>
        op.kind === "finish" && op.trip === list.trip - 1 && op.membership === state.membership,
    );
    return {
      offline: state.offline,
      pending: state.pending,
      conflicts: list.conflicts,
      pendingClosure: closedHere && state.pending > 0 && state.offline,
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

const czechPending = (count: number) => {
  if (count === 1) return "1 změna čeká na odeslání";
  return count < 5 ? `${count} změny čekají na odeslání` : `${count} změn čeká na odeslání`;
};

// Ukrainian: 1, 21, 31 take "зміна"; 2–4, 22–24 take "зміни"; the rest, 11–14 included, "змін".
const ukrainianPending = (count: number) => {
  const tens = count % 100;
  const ones = count % 10;
  if (ones === 1 && tens !== 11) return `${count} зміна очікує на надсилання`;
  if (ones >= 2 && ones <= 4 && (tens < 12 || tens > 14))
    return `${count} зміни очікують на надсилання`;
  return `${count} змін очікують на надсилання`;
};

/** Pending changes, pluralized for the active language. */
export function pendingLabel(count: number) {
  if (count === 0) return t("Vše je odeslané", "Усе надіслано");
  return t(czechPending(count), ukrainianPending(count));
}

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
