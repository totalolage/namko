import * as Arr from "effect/Array";
import type { Intent, List, Row } from "../core";
import { tripPurchases } from "./list-view";

/**
 * F1 shared review, F2 waiting for others, F5 solo close. Only participants
 * (joined or ticked) can finish; editing alone does not count.
 */
type FinishMode = "unavailable" | "solo" | "shared" | "waiting";

export interface FinishView {
  readonly mode: FinishMode;
  readonly carry: readonly Row[];
  readonly bought: ReturnType<typeof tripPurchases>;
  readonly others: number;
}

export const finishView =
  (membership: string) =>
  (list: List): FinishView => {
    const others = Arr.filter(
      list.participants,
      (id) => id !== membership && !Arr.contains(list.finished, id),
    ).length;
    const joined = Arr.contains(list.participants, membership);
    const mode: FinishMode = !joined
      ? "unavailable"
      : Arr.contains(list.finished, membership)
        ? "waiting"
        : others === 0
          ? "solo"
          : "shared";
    return {
      mode,
      carry: Arr.filter(list.rows, (row) => !row.done),
      bought: tripPurchases(list),
      others,
    };
  };

export const joinIntent: Intent = { kind: "join" };
export const finishIntent = (everyone: boolean): Intent => ({ kind: "finish", everyone });
