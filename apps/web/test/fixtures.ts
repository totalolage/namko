import type { Operation } from "../../../packages/core/src/operations";
import type { ClientState } from "../src/household";

let clock = 1;
let serial = 0;

type Payload = Operation extends infer O
  ? O extends Operation
    ? Omit<O, "v" | "id" | "membership" | "trip" | "at">
    : never
  : never;

/** Records operations as one member in one trip, stamped as the sync engine would. */
export const by =
  (meta: { readonly membership: string; readonly trip: number }) =>
  (payload: Payload): Operation => ({
    ...payload,
    v: 1 as const,
    id: `op-${++serial}`,
    membership: meta.membership,
    trip: meta.trip,
    at: clock++,
  });

/** An operation by this device's member in the first trip. */
export const op = by({ membership: "me", trip: 0 });

export const ready = (operations: readonly Operation[]): ClientState => ({
  status: "ready",
  membership: "me",
  operations,
  offline: false,
  pending: 0,
  deferred: 0,
  deferredClosure: false,
});
