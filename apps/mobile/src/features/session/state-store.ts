import type { Client, ClientState } from "../core";
import { initialState } from "./gate";

/** A snapshot store for `useSyncExternalStore` over the client's push subscription. */
export interface StateStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly snapshot: () => ClientState;
}

export function stateStore(client: Pick<Client, "subscribe">): StateStore {
  let current = initialState;
  const listeners = new Set<() => void>();
  client.subscribe((state) => {
    current = state;
    for (const listener of listeners) listener();
  });
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    snapshot: () => current,
  };
}
