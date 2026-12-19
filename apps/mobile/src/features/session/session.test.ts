import { describe, expect, test } from "bun:test";
import type { ClientState } from "../core";
import { gate, initialState } from "./gate";
import { stateStore } from "./state-store";
import { clientTarget } from "./target";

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
