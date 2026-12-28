import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import {
  amountText,
  boughtNow,
  checkIntent,
  combine,
  defaultShare,
  groupNeeds,
  itemNamed,
  lookup,
  moveIndex,
  type Need,
  parseAmount,
  pastBuys,
  pendingClosure,
  projection,
  rowDetail,
  shopping,
  sizeText,
  split,
  suggest,
  tap,
} from "../src/present";
import { by, op } from "./fixtures";

const { units } = projection([]);
const need = (fields: Partial<Need>): Need => ({
  item: "milk",
  name: "Mléko",
  unit: "l",
  amount: 2,
  current: null,
  share: null,
  proposed: null,
  changed: false,
  reviewed: false,
  ...fields,
});

describe("amounts", () => {
  test("format Czech decimals and leave unmeasured amounts blank", () => {
    expect(amountText(units)({ amount: 1.5, unit: "kg" })).toBe("1,5 kg");
    expect(amountText(units)({ amount: 3, unit: "" })).toBe("3");
    expect(amountText(units)({ amount: null, unit: "" })).toBe("");
    expect(sizeText(units)({ amount: 12, unit: "l", label: "12-pack" })).toBe("12-pack · 12 l");
    expect(sizeText(units)({ amount: 2, unit: "", label: "Velké balení" })).toBe(
      "Velké balení · 2",
    );
  });

  test("parse typed amounts with a decimal comma and reject non-numbers", () => {
    expect(parseAmount(" 1,5 ")).toBe(1.5);
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("abc")).toBe("invalid");
    expect(parseAmount("-1")).toBe("invalid");
  });

  test("combine only exact conversions: 500 g, 1 kg and 3 ks", () => {
    expect(
      combine(units)([
        { amount: 500, unit: "g" },
        { amount: 1, unit: "kg" },
        { amount: 3, unit: "ks" },
        { amount: null, unit: "" },
      ]),
    ).toBe("1,5 kg + 3 ks");
    expect(combine(units)([{ amount: 500, unit: "g" }])).toBe("500 g");
    expect(
      combine(units)([
        { amount: 2, unit: "dl" },
        { amount: 1, unit: "l" },
      ]),
    ).toBe("1,2 l");
  });
});

describe("taps follow the household's purchase sizes", () => {
  const usual = (amount: number, label: string) =>
    op({ kind: "buy", item: "milk", unit: "l", amount, purchase: `p${amount}`, label });

  test("no preference records the outstanding amount", () => {
    const shop = projection([
      op({ kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 3 }),
    ]);
    const [row] = shop.rows;
    expect(row && tap(row)).toEqual({ kind: "buy", amount: 3, unit: "l", label: null });
  });

  test("one usual size records it and shows both amounts on the row", () => {
    const shop = projection([
      op({ kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 1 }),
      usual(12, "12-pack"),
      op({ kind: "finish", everyone: false }),
      by({ membership: "me", trip: 1 })({
        kind: "add",
        item: "milk",
        name: "Mléko",
        unit: "l",
        amount: 1,
      }),
    ]);
    const row = shop.rows[0];
    expect(row && tap(row)).toEqual({ kind: "buy", amount: 12, unit: "l", label: "12-pack" });
    expect(row && rowDetail(shop.units)(row)).toBe("1 l zbývá · 12-pack · 12 l obvykle");
  });

  test("competing sizes open the picker", () => {
    const shop = projection([
      op({ kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 1 }),
      usual(12, "12-pack"),
      usual(2, "2-pack"),
      op({ kind: "finish", everyone: false }),
      by({ membership: "me", trip: 1 })({
        kind: "add",
        item: "milk",
        name: "Mléko",
        unit: "l",
        amount: 1,
      }),
    ]);
    const row = shop.rows[0];
    expect(row && tap(row)).toEqual({ kind: "picker" });
  });
  test("unmeasured rows always open the picker even with a usual size", () => {
    const shop = projection([
      op({ kind: "add", item: "bread", name: "Chléb", unit: "", amount: null }),
      op({ kind: "buy", item: "bread", unit: "ks", amount: 1, purchase: "pb1" }),
      op({ kind: "finish", everyone: false }),
      by({ membership: "me", trip: 1 })({
        kind: "add",
        item: "bread",
        name: "Chléb",
        unit: "",
        amount: null,
      }),
    ]);
    const row = shop.rows[0];
    expect(row?.usual).toMatchObject([{ amount: 1, unit: "ks" }]);
    expect(row && tap(row)).toEqual({ kind: "picker" });
  });

  const eggs = (unit: string, amount: number) => [
    op({ kind: "add", item: "eggs", name: "Vejce", unit, amount: 6 }),
    op({ kind: "buy", item: "eggs", unit, amount: 6, purchase: "pe", label: "karton" }),
    op({ kind: "finish", everyone: false }),
    by({ membership: "me", trip: 1 })({ kind: "add", item: "eggs", name: "Vejce", unit, amount }),
  ];

  test("pieces record their count at once and read without a unit", () => {
    const shop = projection(eggs("ks", 3));
    const row = shop.rows[0];
    expect(row?.usual).toMatchObject([{ amount: 6, unit: "ks", label: "karton" }]);
    expect(row && tap(row)).toEqual({ kind: "buy", amount: 3, unit: "ks", label: null });
    expect(row && rowDetail(shop.units)(row)).toBe("3");
  });

  test("a single piece needs no count on the row", () => {
    const shop = projection([
      op({ kind: "add", item: "card", name: "Přání", unit: "ks", amount: 1 }),
    ]);
    const row = shop.rows[0];
    expect(row && rowDetail(shop.units)(row)).toBe("");
  });

  test("packs always ask for their contents", () => {
    const shop = projection(eggs("balení", 2));
    const row = shop.rows[0];
    expect(row && tap(row)).toEqual({ kind: "pack" });
    expect(row && rowDetail(shop.units)(row)).toBe(
      amountText(shop.units)({ amount: 2, unit: "balení" }),
    );
  });

  test("cups ask for their contents even with a single usual size", () => {
    const shop = projection([
      op({ kind: "add", item: "cream", name: "Smetana", unit: "kelímek", amount: 1 }),
      op({ kind: "buy", item: "cream", unit: "kelímek", amount: 2, purchase: "old" }),
      op({ kind: "finish", everyone: false }),
      by({ membership: "me", trip: 1 })({
        kind: "add",
        item: "cream",
        name: "Smetana",
        unit: "kelímek",
        amount: 1,
      }),
    ]);
    const row = shop.rows[0];
    expect(row && tap(row)).toEqual({ kind: "pack" });
    expect(row && rowDetail(shop.units)(row)).toBe(
      amountText(shop.units)({ amount: 1, unit: "kelímek" }),
    );
  });

  test("pack purchases read as count × contents", () => {
    expect(sizeText(units)({ amount: 2, unit: "balení", pack: { amount: 1, unit: "l" } })).toBe(
      "2 × 1 l",
    );
    expect(
      sizeText(units)({
        amount: 1,
        unit: "balení",
        label: "Akce",
        pack: { amount: 500, unit: "g" },
      }),
    ).toBe("Akce · 1 × 500 g");
  });
});

describe("list order", () => {
  const shop = projection([
    op({ kind: "add", item: "a", name: "Chléb", unit: "", amount: null }),
    op({ kind: "add", item: "b", name: "Mléko", unit: "l", amount: 1 }),
    op({ kind: "buy", item: "a", unit: "ks", amount: 1, purchase: "pa" }),
  ]);

  test("splits outstanding rows from bought ones without reordering", () => {
    const { outstanding, bought } = split(shop.rows);
    expect(Arr.map(outstanding, (row) => row.name)).toEqual(["Mléko"]);
    expect(Arr.map(bought, (row) => row.name)).toEqual(["Chléb"]);
  });

  test("explicit moves stay inside the trip's rows", () => {
    const [first, second] = shop.rows;
    expect(first && moveIndex({ rows: shop.rows, row: first, step: -1 })).toBeNull();
    expect(first && moveIndex({ rows: shop.rows, row: first, step: 1 })).toBe(1);
    expect(second && moveIndex({ rows: shop.rows, row: second, step: 1 })).toBeNull();
  });

  test("ticking makes a shopper and editing alone does not", () => {
    expect(shopping({ shop, me: "me" })).toBe("shopping");
    expect(shopping({ shop, me: "other" })).toBe("idle");
    expect(shopping({ shop: { participants: ["me"], finished: ["me"] }, me: "me" })).toBe(
      "finished",
    );
  });
  test("boughtNow matches unmeasured rows without capturing another measured row's buys", () => {
    const mixed = projection([
      op({ kind: "add", item: "a", name: "Fazole", unit: "", amount: null }),
      op({ kind: "add", item: "a", name: "Fazole", unit: "g", amount: 400 }),
      op({ kind: "buy", item: "a", unit: "g", amount: 400, purchase: "pg" }),
      op({ kind: "buy", item: "a", unit: "ks", amount: 1, purchase: "pks" }),
    ]);
    const unmeasuredRow = Option.getOrUndefined(
      Arr.findFirst(mixed.rows, (row) => row.amount === null),
    );
    const measuredRow = Option.getOrUndefined(
      Arr.findFirst(mixed.rows, (row) => row.amount !== null),
    );
    expect(unmeasuredRow && boughtNow({ shop: mixed, row: unmeasuredRow })).toMatchObject([
      { purchase: "pks" },
    ]);
    expect(measuredRow && boughtNow({ shop: mixed, row: measuredRow })).toMatchObject([
      { purchase: "pg" },
    ]);
  });
});

describe("kitchen check", () => {
  test("adds the recipe share to amounts already listed", () => {
    const fresh = need({ amount: 2, current: 1 });
    expect(defaultShare(fresh)).toBe(2);
    expect(checkIntent({ need: fresh, share: 2 })).toMatchObject({
      amount: 3,
      share: 2,
      expected: 2,
    });
  });

  test("a review replaces only the recipe contribution", () => {
    const reviewed = need({
      amount: 1,
      current: 3,
      share: 2,
      proposed: 2,
      changed: true,
      reviewed: true,
    });
    expect(defaultShare(reviewed)).toBe(1);
    expect(checkIntent({ need: reviewed, share: 1 })).toMatchObject({
      amount: 2,
      share: 1,
      expected: 1,
    });
  });

  test("unmeasured needs keep the listed amount", () => {
    const salt = need({ item: "salt", name: "Sůl", unit: "", amount: null });
    expect(defaultShare(salt)).toBeNull();
    expect(checkIntent({ need: salt, share: null })).toMatchObject({ amount: null, share: null });
  });

  test("groups needs by item and combines their units", () => {
    const groups = groupNeeds(units)([
      need({ item: "potato", name: "Brambory", unit: "g", amount: 500 }),
      need({ item: "potato", name: "Brambory", unit: "kg", amount: 1 }),
      need({ item: "potato", name: "Brambory", unit: "ks", amount: 3 }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.total).toBe("1,5 kg + 3 ks");
  });
});

describe("household vocabulary", () => {
  const catalog = new Map([
    ["1", "Mléko"],
    ["2", "Mléčná rýže"],
    ["3", "Jogurt"],
  ]);

  test("suggests prefix matches first and finds exact names ignoring case", () => {
    expect(Arr.map(suggest({ catalog, text: "ml" }), (m) => m.name)).toEqual([
      "Mléčná rýže",
      "Mléko",
    ]);
    expect(suggest({ catalog, text: "  " })).toEqual([]);
    expect(itemNamed({ catalog, name: " jogurt " })).toBe("3");
    expect(itemNamed({ catalog, name: "Sýr" })).toBeNull();
  });

  test("ingredient lookup lists every item for blank text and offers new only for unknown names", () => {
    const names = (text: string) => Arr.map(lookup({ catalog, text }).matches, (m) => m.name);
    expect(names("  ")).toEqual(["Jogurt", "Mléčná rýže", "Mléko"]);
    expect(lookup({ catalog, text: "  " }).create).toBeNull();
    expect(names("ml")).toEqual(["Mléčná rýže", "Mléko"]);
    expect(lookup({ catalog, text: "ml" }).create).toBe("ml");
    expect(lookup({ catalog, text: " mléko " })).toEqual({
      matches: [{ item: "1", name: "Mléko" }],
      create: null,
    });
    expect(lookup({ catalog, text: " Sýr " })).toEqual({ matches: [], create: "Sýr" });
  });

  test("past purchases are searchable newest first, one per size", () => {
    const shop = projection([
      op({ kind: "add", item: "y", name: "Jogurt", unit: "ks", amount: 2 }),
      op({ kind: "buy", item: "y", unit: "ks", amount: 2, purchase: "a" }),
      op({ kind: "finish", everyone: false }),
      by({ membership: "me", trip: 1 })({
        kind: "add",
        item: "y",
        name: "Jogurt",
        unit: "ks",
        amount: 2,
      }),
      by({ membership: "me", trip: 1 })({
        kind: "buy",
        item: "y",
        unit: "ks",
        amount: 2,
        purchase: "b",
      }),
    ]);
    const found = pastBuys({ shop, text: "jog" });
    expect(found).toHaveLength(1);
    expect(found[0]?.buy.purchase).toBe("b");
    expect(pastBuys({ shop, text: "sýr" })).toEqual([]);
  });

  test("only a deferred finish is a pending closure", () => {
    expect(pendingClosure({ deferredClosure: true })).toBe(true);
    expect(pendingClosure({ deferredClosure: false })).toBe(false);
  });
});
