import type { ClientState } from "../core";

/**
 * The access surface for a client state, named by gallery screen:
 * A1 sign in, A2 waiting, A3 declined, A4 removed, A7 first sync and `ready`.
 * No household content renders before `ready`.
 */
export type Gate =
  | { readonly screen: "A1" }
  | { readonly screen: "A2" }
  | { readonly screen: "A3" }
  | { readonly screen: "A4" }
  | { readonly screen: "A7"; readonly retry: boolean }
  | { readonly screen: "upgrade" }
  | { readonly screen: "ready" };

export function gate(state: ClientState): Gate {
  switch (state.status) {
    case "login":
      return { screen: "A1" };
    case "waiting":
      return { screen: "A2" };
    case "declined":
      return { screen: "A3" };
    case "removed":
      return { screen: "A4" };
    case "ready":
      return { screen: "ready" };
    case "incompatible":
      return { screen: "upgrade" };
    case "error":
      return { screen: "A7", retry: true };
    case "loading":
      return { screen: "A7", retry: state.offline };
  }
}

/** The state before the client reports anything. */
export const initialState: ClientState = {
  status: "loading",
  membership: "",
  operations: [],
  offline: false,
  pending: 0,
  deferred: 0,
  deferredClosure: false,
};
