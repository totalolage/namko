import { expect, test } from "bun:test";
import { household } from "../operations-fixture";
import { initialState } from "../session/gate";
import { resolveIntent, syncView } from "./sync";

test("an offline closure stays pending while the next list is usable (S1, S2)", () => {
  const home = household();
  home.send("f", { kind: "add", item: "bread", name: "Chléb", unit: "ks", amount: 1 });
  home.send("f", { kind: "join" });
  home.send("f", { kind: "finish", everyone: true });
  const state = {
    ...initialState,
    status: "ready" as const,
    membership: "f",
    operations: home.operations,
  };
  expect(syncView({ ...state, offline: true, pending: 3 })(home.list()).pendingClosure).toBe(true);
  expect(syncView({ ...state, offline: false, pending: 0 })(home.list()).pendingClosure).toBe(
    false,
  );
  home.send("f", { kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 1 });
  const later = { ...state, operations: home.operations, offline: true, pending: 1 };
  expect(syncView(later)(home.list())).toEqual({ conflicts: [], pendingClosure: false });
});

test("duplicate purchases ask once and the first resolution decides (S4, S8)", () => {
  const home = household();
  home.send("f", { kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 1 });
  home.send("f", { kind: "buy", item: "milk", unit: "l", amount: 1, purchase: "a" });
  home.send("o", { kind: "buy", item: "milk", unit: "l", amount: 1, purchase: "b" });
  const [conflict] = syncView(initialState)(home.list()).conflicts;
  expect(conflict?.choices).toHaveLength(2);
  if (conflict === undefined) return;
  home.send("o", resolveIntent(conflict.choices[0] ?? "")(conflict));
  expect(syncView(initialState)(home.list())).toEqual({ conflicts: [], pendingClosure: false });
  expect(resolveIntent("x")({ id: "c" })).toEqual({ kind: "resolve", conflict: "c", choice: "x" });
});
