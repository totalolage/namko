import * as Arr from "effect/Array";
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

/** Czech plural for pending changes. */
export function pendingLabel(count: number) {
  if (count === 0) return "Vše je odeslané";
  if (count === 1) return "1 změna čeká na odeslání";
  return count < 5 ? `${count} změny čekají na odeslání` : `${count} změn čeká na odeslání`;
}
