import { afterEach, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import { setLocale } from "../../locale";
import { household } from "../operations-fixture";
import {
  mergeIntent,
  mergeView,
  pastDraft,
  pastItems,
  restockIntent,
  skipIntent,
  suggestions,
} from "./restock";

afterEach(() => setLocale("cs"));

test("history is searchable after one trip and re-adding prefills the last size (R0–R2)", () => {
  const home = household();
  home.send("f", { kind: "add", item: "yog", name: "Jogurt", unit: "ks", amount: 2 });
  home.send("f", { kind: "buy", item: "yog", unit: "ks", amount: 2, purchase: "p1" });
  home.send("f", { kind: "finish", everyone: false });
  const list = home.list();
  expect(suggestions(list)).toEqual([]);
  const [past] = pastItems("jog")(list);
  expect(past?.name).toBe("Jogurt");
  expect(past === undefined ? undefined : pastDraft(past)).toEqual({
    name: "Jogurt",
    amount: "2",
    unit: "ks",
  });
  expect(pastItems("mléko")(list)).toEqual([]);
  expect(
    pastDraft({
      name: "Chléb",
      last: {
        v: 1,
        id: "b-legacy",
        membership: "f",
        trip: 0,
        at: 1,
        kind: "buy",
        item: "bread",
        unit: "",
        amount: null,
        purchase: "p-legacy",
      },
    }),
  ).toEqual({ name: "Chléb", amount: "", unit: "" });
});

test("restock intents add, skip, hide and merge without automatic additions (R1, R3)", () => {
  const row = {
    item: "milk",
    name: "Mléko",
    unit: "l",
    amount: 2,
    due: 2,
    done: false,
    usual: [],
    sizes: [],
  };
  expect(restockIntent(row)).toEqual({
    kind: "add",
    item: "milk",
    name: "Mléko",
    unit: "l",
    amount: 2,
  });
  expect(skipIntent(false)(row)).toEqual({ kind: "skip", item: "milk", forever: false });
  expect(skipIntent(true)(row)).toEqual({ kind: "skip", item: "milk", forever: true });
  expect(mergeIntent("onion")("onion-2")).toEqual({
    kind: "merge",
    item: "onion-2",
    into: "onion",
  });
  expect(suggestions({ restock: [row], rows: [row] })).toEqual([{ row, listed: row }]);
});

test("merge picks the duplicate first, then the surviving item", () => {
  const catalog = new Map([
    ["onion-2", "Cibule červená"],
    ["onion", "Cibule"],
    ["leek", "Pórek"],
  ]);
  const first = mergeView({ duplicate: "", survivor: "" })(catalog);
  expect(first.prompt).toBe("Vyberte duplicitní položku.");
  expect(Arr.map(first.candidates, ([item]) => item)).toEqual(["onion", "onion-2", "leek"]);
  expect(first.ready).toBe(false);
  const second = mergeView({ duplicate: "onion-2", survivor: "onion" })(catalog);
  expect(second.prompt).toBe("Sloučit „Cibule červená“ do:");
  expect(Arr.map(second.candidates, ([item]) => item)).toEqual(["onion", "leek"]);
  expect(second).toMatchObject({ kept: "Cibule", ready: true });
  expect(mergeView({ duplicate: "gone", survivor: "" })(catalog).prompt).toBe("Sloučit „gone“ do:");
});

test("merge prompts follow the active language and keep household names", () => {
  setLocale("uk");
  const catalog = new Map([
    ["onion-2", "Cibule červená"],
    ["onion", "Cibule"],
  ]);
  expect(mergeView({ duplicate: "", survivor: "" })(catalog).prompt).toBe(
    "Виберіть товар-дублікат.",
  );
  expect(mergeView({ duplicate: "onion-2", survivor: "onion" })(catalog)).toMatchObject({
    prompt: "Об’єднати «Cibule červená» з:",
    kept: "Cibule",
  });
});
