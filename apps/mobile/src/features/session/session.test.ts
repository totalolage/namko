import { describe, expect, test } from "bun:test";
import type { ClientState } from "../core";
import { gate, initialState } from "./gate";
import { stateStore } from "./state-store";
import { clientTarget } from "./target";
import { browserWake, canWake, foregroundWake } from "./wake";

const state = (status: ClientState["status"], offline = false): ClientState => ({
  ...initialState,
  status,
  offline,
});

describe("access gate", () => {
  test("maps each client status to its gallery screen", () => {
    expect(gate(state("login"))).toEqual({ screen: "A1" });
    expect(gate(state("waiting"))).toEqual({ screen: "A2" });
    expect(gate(state("declined"))).toEqual({ screen: "A3" });
    expect(gate(state("removed"))).toEqual({ screen: "A4" });
    expect(gate(state("ready"))).toEqual({ screen: "ready" });
  });

  test("first sync waits online and offers a retry offline or after an error (A7)", () => {
    expect(gate(state("loading"))).toEqual({ screen: "A7", retry: false });
    expect(gate(state("loading", true))).toEqual({ screen: "A7", retry: true });
    expect(gate(state("error"))).toEqual({ screen: "A7", retry: true });
    expect(gate(state("incompatible"))).toEqual({ screen: "upgrade" });
  });
});

describe("client target", () => {
  test("the Expo web build is the PWA on the page origin", () => {
    expect(
      clientTarget({ os: "web", pageOrigin: "https://h.example", embeddedOrigin: "https://x" }),
    ).toEqual({ origin: "https://h.example", platform: "pwa" });
    expect(clientTarget({ os: "web", pageOrigin: undefined, embeddedOrigin: "x" })).toBeUndefined();
  });

  test("Android uses the embedded household origin", () => {
    expect(
      clientTarget({ os: "android", pageOrigin: undefined, embeddedOrigin: "https://h.example" }),
    ).toEqual({ origin: "https://h.example", platform: "android" });
    expect(
      clientTarget({ os: "android", pageOrigin: undefined, embeddedOrigin: "" }),
    ).toBeUndefined();
    expect(clientTarget({ os: "ios", pageOrigin: undefined, embeddedOrigin: "x" })).toBeUndefined();
  });
});

describe("state store", () => {
  test("starts loading, then mirrors pushed states to subscribers until unsubscribed", () => {
    let push: (next: ClientState) => void = () => undefined;
    const store = stateStore({
      subscribe: (listener) => {
        push = listener;
        return () => undefined;
      },
    });
    expect(store.snapshot()).toBe(initialState);
    let calls = 0;
    const stop = store.subscribe(() => {
      calls += 1;
    });
    const ready = state("ready");
    push(ready);
    expect(store.snapshot()).toBe(ready);
    stop();
    push(state("login"));
    expect(calls).toBe(1);
    expect(store.snapshot().status).toBe("login");
  });
});

test("only recoverable states wake and startup has no deferred status", () => {
  expect(initialState).toMatchObject({ deferred: 0, deferredClosure: false });
  expect(canWake("ready")).toBe(true);
  expect(canWake("error")).toBe(true);
  expect(canWake("waiting")).toBe(true);
  expect(canWake("loading")).toBe(false);
  expect(canWake("login")).toBe(false);
  expect(canWake("declined")).toBe(false);
  expect(canWake("removed")).toBe(false);
  expect(canWake("incompatible")).toBe(false);
});

function eventHub() {
  const listeners = new Map<string, Set<() => void>>();
  return {
    addEventListener: (type: string, listener: () => void) => {
      const set = listeners.get(type) ?? new Set<() => void>();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener: (type: string, listener: () => void) => {
      listeners.get(type)?.delete(listener);
    },
    emit: (type: string) => {
      for (const listener of listeners.get(type) ?? []) listener();
    },
  };
}

test("browser wakes on reconnect, restore and visible pages until unmount", () => {
  const window = eventHub();
  const page = Object.assign(eventHub(), { visibilityState: "hidden" });
  let wakes = 0;
  const unsubscribe = browserWake({
    window,
    page,
    wake: () => {
      wakes += 1;
    },
  });
  page.emit("visibilitychange");
  expect(wakes).toBe(0);
  page.visibilityState = "visible";
  const signal = () => {
    window.emit("online");
    window.emit("pageshow");
    page.emit("visibilitychange");
  };
  signal();
  expect(wakes).toBe(3);
  unsubscribe();
  signal();
  expect(wakes).toBe(3);
});

test("native wake requires returning from background or inactive", () => {
  let wakes = 0;
  const change = foregroundWake({
    initial: null,
    wake: () => {
      wakes += 1;
    },
  });
  for (const phase of ["active", "active", "background", "active", "inactive", "active", "active"])
    change(phase);
  expect(wakes).toBe(2);
});
