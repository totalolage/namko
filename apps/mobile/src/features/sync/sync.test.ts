import { afterEach, expect, test } from "bun:test";
import { setLocale } from "../../locale";
import { household } from "../operations-fixture";
import { initialState } from "../session/gate";
import { pendingLabel, resolveIntent, settledMessage, syncView } from "./sync";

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
  expect(syncView({ ...state, offline: true, pending: 3 })(home.list()).pendingClosure).toBe(true);
  expect(syncView({ ...state, offline: false, pending: 0 })(home.list()).pendingClosure).toBe(
    false,
  );
});

test("duplicate purchases ask once and the first resolution decides (S4, S8)", () => {
  const home = household();
  home.send("f", { kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 1 });
  home.send("f", { kind: "buy", item: "milk", unit: "l", amount: 1, purchase: "a" });
  home.send("o", { kind: "buy", item: "milk", unit: "l", amount: 1, purchase: "b" });
  const [conflict] = home.list().conflicts;
  expect(conflict?.choices).toHaveLength(2);
  if (conflict === undefined) return;
  home.send("o", resolveIntent(conflict.choices[0] ?? "")(conflict));
  expect(home.list().conflicts).toEqual([]);
  expect(resolveIntent("x")({ id: "c" })).toEqual({ kind: "resolve", conflict: "c", choice: "x" });
});

test("pending counts use Czech plurals", () => {
  expect(pendingLabel(0)).toBe("Vše je odeslané");
  expect(pendingLabel(1)).toBe("1 změna čeká na odeslání");
  expect(pendingLabel(3)).toBe("3 změny čekají na odeslání");
  expect(pendingLabel(7)).toBe("7 změn čeká na odeslání");
});

test("Ukrainian pending counts take the form the number demands", () => {
  setLocale("uk");
  expect(pendingLabel(0)).toBe("Усе надіслано");
  const forms = [
    { counts: [1, 21, 31, 101, 121, 1001], ending: "зміна очікує на надсилання" },
    { counts: [2, 3, 4, 22, 24, 102, 1004], ending: "зміни очікують на надсилання" },
    {
      counts: [5, 9, 10, 11, 12, 13, 14, 15, 20, 25, 100, 111, 112, 114, 1011],
      ending: "змін очікують на надсилання",
    },
  ];
  for (const { counts, ending } of forms) {
    for (const count of counts) expect(pendingLabel(count)).toBe(`${count} ${ending}`);
  }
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
