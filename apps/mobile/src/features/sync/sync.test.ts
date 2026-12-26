import { afterEach, expect, test } from "bun:test";
import { setLocale } from "../../locale";
import { household } from "../operations-fixture";
import { initialState } from "../session/gate";
import { listStatus, resolveIntent, settledMessage, syncView } from "./sync";

afterEach(() => setLocale("cs"));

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
  for (const offline of [true, false]) {
    const pending = { ...state, offline, pending: 3, deferred: 2 };
    expect(syncView(pending)(home.list()).pendingClosure).toBe(false);
    expect(syncView({ ...pending, deferredClosure: true })(home.list()).pendingClosure).toBe(true);
  }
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

test("the settled conflict names the stored choice in the active language (S8)", () => {
  expect(settledMessage("")).toContain("jako první");
  expect(settledMessage("Sečíst")).toBe(
    "Vaše volba: Sečíst. Pokud někdo rozhodl dřív, platí jeho volba.",
  );
  setLocale("uk");
  expect(settledMessage("")).toBe("Для всіх діє рішення, яке сервер прийняв першим.");
  expect(settledMessage("Sečíst")).toBe(
    "Ваш вибір: Додати кількості. Якщо хтось вирішив раніше, діє його вибір.",
  );
});

test("EmptyList and ListTop notices stay fixed through fast, offline and slow closures", () => {
  for (const client of [
    initialState,
    { ...initialState, pending: 1 },
    { ...initialState, pending: 1, deferred: 1, deferredClosure: true, offline: true },
    { ...initialState, pending: 1, deferred: 1, deferredClosure: true },
  ]) {
    const sync = syncView(client)({ conflicts: [] });
    for (const empty of [true, false]) {
      const view = { empty, everythingBought: false };
      expect(listStatus({ view, sync, failed: false, purchases: 0 })).toEqual({
        empty,
        showConflict: false,
        showFailure: false,
        conflict: false,
        failed: false,
      });
    }
  }
});
