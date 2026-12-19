import { afterEach, describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { setLocale } from "../../locale";
import type { Buy, Row } from "../core";
import { ids } from "../operations-fixture";
import {
  canDecrement,
  customPurchase,
  earlierPacks,
  packageDraft,
  packageTotal,
  packSelected,
  parseCount,
  purchaseButtonLabel,
  purchaseOptions,
  sizeFromParams,
  stepCount,
  tap,
} from "./purchase";

const makeBuy = (overrides: Partial<Buy> = {}): Buy => ({
  v: 1,
  id: "b1",
  membership: "f",
  trip: 0,
  at: 1,
  kind: "buy",
  item: "milk",
  unit: "l",
  amount: 1,
  purchase: "p1",
  ...overrides,
});

const milkRow = (overrides: Partial<Row> = {}): Row => ({
  item: "milk",
  name: "Mléko",
  unit: "l",
  amount: 3,
  due: 3,
  done: false,
  usual: [],
  sizes: [],
  ...overrides,
});

describe("size picker and tap behavior", () => {
  afterEach(() => setLocale("cs"));

  test("tap always records listed outstanding amount regardless of usual history", () => {
    const usual = [
      makeBuy({ amount: 2, label: "2 × 1 l", purchase: "p1" }),
      makeBuy({ amount: 12, label: "12 × 1 l", purchase: "p2" }),
    ];
    expect(tap(ids("t"))(milkRow({ due: 3, usual }))).toEqual({
      kind: "buy",
      item: "milk",
      unit: "l",
      amount: 3,
      purchase: "t-1",
    });
    expect(tap(ids("s"))(milkRow({ due: 2, usual: [usual[0] ?? makeBuy()] }))).toEqual({
      kind: "buy",
      item: "milk",
      unit: "l",
      amount: 2,
      purchase: "s-1",
    });
    expect(tap(ids("u"))(milkRow({ due: null, unit: "", amount: null, usual }))).toEqual({
      kind: "buy",
      item: "milk",
      unit: "",
      amount: null,
      purchase: "u-1",
    });
  });

  test("usual choices show total and distinct label without repeated info or remaining tags", () => {
    const row = milkRow({
      due: 3,
      usual: [
        makeBuy({ amount: 2, unit: "l", label: "2 × 1 l", purchase: "p1" }),
        makeBuy({ amount: 12, unit: "l", label: "12 × 1 l", purchase: "p2" }),
        makeBuy({ amount: 1, unit: "l", label: "1 l", purchase: "p3" }),
        makeBuy({ amount: 0.5, unit: "l", purchase: "p4" }),
        makeBuy({ amount: null, unit: "", label: "Karton", purchase: "p5" }),
        makeBuy({ amount: null, unit: "", purchase: "p6" }),
      ],
    });
    const options = purchaseOptions(ids("o"))(row);
    expect(Arr.map(options.usual, (o) => ({ title: o.title, detail: o.detail }))).toEqual([
      { title: "2 l", detail: "2 × 1 l" },
      { title: "12 l", detail: "12 × 1 l" },
      { title: "1 l", detail: "" },
      { title: "0,5 l", detail: "" },
      { title: "Karton", detail: "" },
      { title: "Bez množství", detail: "" },
    ]);
    expect(options.planned).toEqual({
      key: "planned",
      title: "3 l",
      detail: "Podle seznamu",
      intent: { kind: "buy", item: "milk", unit: "l", amount: 3, purchase: "o-7" },
    });
    expect(purchaseOptions(ids("z"))(milkRow({ due: 0 })).planned).toBeUndefined();
  });
});

describe("earlier packs, stepper and custom pack prefill", () => {
  afterEach(() => setLocale("cs"));

  test("12×1 l prefills as 12 bottles of 1 l and plus increments by one bottle", () => {
    const row = milkRow({
      sizes: [
        makeBuy({ amount: 0.5, unit: "l", purchase: "s1" }),
        makeBuy({ amount: 1, unit: "l", purchase: "s2" }),
        makeBuy({ amount: 12, unit: "l", label: "12 × 1 l", purchase: "s3" }),
        makeBuy({ amount: 12, unit: "l", label: "12 × 1 l", purchase: "s4" }),
        makeBuy({ amount: 0, unit: "l", purchase: "bad" }),
        makeBuy({ amount: 12, unit: "ks", label: "Plato", purchase: "s5" }),
        makeBuy({ amount: null, unit: "", purchase: "s6" }),
      ],
    });
    const packs = earlierPacks(row);
    expect(Arr.map(packs, (p) => p.label)).toEqual([
      "0,5 l",
      "1 l",
      "12 × 1 l",
      "Plato · 12 ks",
      "Bez množství",
    ]);
    const twelve = packs[2];
    if (twelve === undefined) throw new Error("missing 12 × 1 l pack");
    expect(twelve.draft).toEqual({ count: "12", contents: "1", unit: "l", label: "" });
    expect(packSelected(twelve.draft)(twelve.draft)).toBe(true);
    expect(purchaseButtonLabel(twelve.draft)).toBe("Do košíku · 12 l");

    const thirteen = { ...twelve.draft, count: stepCount(1)(twelve.draft.count) };
    expect(thirteen).toEqual({ count: "13", contents: "1", unit: "l", label: "" });
    expect(packSelected(twelve.draft)(thirteen)).toBe(false);
    expect(purchaseButtonLabel(thirteen)).toBe("Do košíku · 13 l");

    const recorded = customPurchase({ row, draft: thirteen, id: ids("c") });
    expect(recorded).toEqual({
      ok: true,
      value: {
        kind: "buy",
        item: "milk",
        unit: "l",
        amount: 13,
        label: "13 × 1 l",
        purchase: "c-1",
      },
    });
  });

  test("packageDraft parses tight 12×1 l, unitless packs, decimal packs and falls back cleanly", () => {
    const row = milkRow({ due: 0, amount: 3 });
    expect(packageDraft(undefined)(row)).toEqual({
      count: "1",
      contents: "3",
      unit: "l",
      label: "",
    });
    expect(packageDraft(undefined)(milkRow({ due: 0, amount: 0 }))).toEqual({
      count: "1",
      contents: "",
      unit: "l",
      label: "",
    });
    expect(packageDraft({ amount: 12, unit: "l", label: "12×1 l" })(row)).toEqual({
      count: "12",
      contents: "1",
      unit: "l",
      label: "",
    });
    expect(packageDraft({ amount: 6, unit: "l", label: "12 × 0.5 l" })(row)).toEqual({
      count: "12",
      contents: "0,5",
      unit: "l",
      label: "",
    });
    expect(packageDraft({ amount: 12, unit: "", label: "12 × 1" })(row)).toEqual({
      count: "12",
      contents: "1",
      unit: "",
      label: "",
    });
    expect(packageDraft({ amount: 2, unit: "l", label: "2 × karton" })(row)).toEqual({
      count: "1",
      contents: "2",
      unit: "l",
      label: "2 × karton",
    });
    expect(packageDraft({ amount: 2, unit: "", label: "2 × karton" })(row)).toEqual({
      count: "1",
      contents: "2",
      unit: "",
      label: "2 × karton",
    });
    expect(packageDraft({ amount: 6, unit: "l", label: "12 × 1 l" })(row)).toEqual({
      count: "1",
      contents: "6",
      unit: "l",
      label: "12 × 1 l",
    });
    expect(packageDraft({ amount: 12, unit: "ks", label: "12 × 1 l" })(row)).toEqual({
      count: "1",
      contents: "12",
      unit: "ks",
      label: "12 × 1 l",
    });
    expect(packageDraft({ amount: null, unit: "", label: "12 × 1 l" })(row)).toEqual({
      count: "1",
      contents: "",
      unit: "",
      label: "12 × 1 l",
    });
    expect(
      earlierPacks(
        milkRow({ sizes: [makeBuy({ amount: 5, unit: "kg", label: "2 × 1 l", purchase: "m1" })] }),
      ),
    ).toEqual([
      {
        key: "5\u0000kg\u00002 × 1 l",
        label: "2 × 1 l · 5 kg",
        draft: { count: "1", contents: "5", unit: "kg", label: "2 × 1 l" },
      },
    ]);
    expect(packageDraft({ amount: Number.NaN, unit: "l", label: undefined })(row)).toEqual({
      count: "1",
      contents: "",
      unit: "l",
      label: "",
    });
  });

  test("packSelected matches equivalent numeric drafts and rejects invalid drafts", () => {
    const half = { count: "1", contents: "0,5", unit: "l", label: "" };
    expect(packSelected(half)({ count: " 1 ", contents: "0.5", unit: " l ", label: " " })).toBe(
      true,
    );
    expect(packSelected(half)({ count: "0", contents: "0,5", unit: "l", label: "" })).toBe(false);
    expect(packSelected(half)({ count: "1", contents: "bad", unit: "l", label: "" })).toBe(false);
    expect(packSelected(half)({ count: "1", contents: "0,5", unit: "ml", label: "" })).toBe(false);
    expect(packSelected(half)({ count: "1", contents: "0,5", unit: "l", label: "Karton" })).toBe(
      false,
    );
  });

  test("stepper helpers clamp invalid values and respect bounds", () => {
    expect(parseCount(" 12 ")).toEqual(Option.some(12));
    expect(parseCount("0")).toEqual(Option.none());
    expect(parseCount("-1")).toEqual(Option.none());
    expect(parseCount("1.5")).toEqual(Option.none());
    expect(parseCount("1e3")).toEqual(Option.none());
    expect(parseCount("1000000001")).toEqual(Option.none());
    expect(canDecrement("2")).toBe(true);
    expect(canDecrement("1")).toBe(false);
    expect(canDecrement("")).toBe(false);
    expect(canDecrement("abc")).toBe(false);
    expect(stepCount(-1)("1")).toBe("1");
    expect(stepCount(-1)("12")).toBe("11");
    expect(stepCount(1)("12")).toBe("13");
    expect(stepCount(1)("")).toBe("1");
    expect(stepCount(1)("abc")).toBe("1");
    expect(stepCount(1)("1000000000")).toBe("1000000000");
  });

  test("sizeFromParams parses valid params and guards invalid amounts", () => {
    expect(sizeFromParams({})).toBeUndefined();
    expect(sizeFromParams({ amount: "12", sizeUnit: "l", label: "12 × 1 l" })).toEqual({
      amount: 12,
      unit: "l",
      label: "12 × 1 l",
    });
    expect(sizeFromParams({ amount: "0,5", sizeUnit: "l" })).toEqual({
      amount: 0.5,
      unit: "l",
    });
    expect(sizeFromParams({ amount: "", sizeUnit: "", label: "Karton" })).toEqual({
      amount: null,
      unit: "",
      label: "Karton",
    });
    expect(sizeFromParams({ amount: "", sizeUnit: "" })).toEqual({
      amount: null,
      unit: "",
    });
    expect(sizeFromParams({ amount: "abc", sizeUnit: "l" })).toBeUndefined();
    expect(sizeFromParams({ amount: "0", sizeUnit: "l" })).toBeUndefined();
    expect(sizeFromParams({ amount: "-3", sizeUnit: "l" })).toBeUndefined();
  });

  test("validation guards zero, negative, unmeasured multiples, overflow and overlong labels", () => {
    const row = milkRow();
    expect(packageTotal({ count: "1", contents: "0", unit: "l", label: "" })).toEqual({
      ok: false,
      error: "Obsah musí být větší než nula.",
    });
    expect(packageTotal({ count: "2", contents: "", unit: "l", label: "" })).toEqual({
      ok: false,
      error: "Zadejte obsah balení.",
    });
    expect(packageTotal({ count: "1000000", contents: "10000", unit: "l", label: "" })).toEqual({
      ok: false,
      error: "Celkové množství je příliš velké.",
    });
    expect(
      packageTotal({ count: "1", contents: "1", unit: "l", label: Str.repeat(257)("x") }),
    ).toEqual({
      ok: false,
      error: "Název je příliš dlouhý.",
    });
    expect(
      customPurchase({
        row,
        draft: { count: "1", contents: "0", unit: "l", label: "" },
        id: ids(),
      }).ok,
    ).toBe(false);
    expect(purchaseButtonLabel({ count: "1", contents: "0", unit: "l", label: "" })).toBe(
      "Do košíku",
    );
    expect(purchaseButtonLabel({ count: "1", contents: "", unit: "", label: "" })).toBe(
      "Do košíku",
    );
    expect(purchaseButtonLabel({ count: "2", contents: "3", unit: "", label: "" })).toBe(
      "Do košíku · 6",
    );
    expect(
      customPurchase({
        row,
        draft: { count: "12", contents: "1", unit: "l", label: "Karton" },
        id: ids("k"),
      }),
    ).toEqual({
      ok: true,
      value: {
        kind: "buy",
        item: "milk",
        unit: "l",
        amount: 12,
        label: "Karton",
        purchase: "k-1",
      },
    });
    expect(
      customPurchase({
        row,
        draft: { count: "2", contents: "1", unit: " LZICE ", label: "" },
        id: ids("u"),
        units: ["g", "l", "lžíce"],
      }),
    ).toEqual({
      ok: true,
      value: {
        kind: "buy",
        item: "milk",
        unit: "lžíce",
        amount: 2,
        label: "2 × 1 lžíce",
        purchase: "u-1",
      },
    });
    expect(
      purchaseButtonLabel({ count: "2", contents: "1", unit: "PL", label: "", units: ["lžíce"] }),
    ).toBe("Do košíku · 2 lžíce");
  });

  test("Ukrainian translations cover validation errors and live button copy", () => {
    setLocale("uk");
    expect(packageTotal({ count: "1", contents: "0", unit: "l", label: "" })).toEqual({
      ok: false,
      error: "Вміст має бути більшим за нуль.",
    });
    expect(packageTotal({ count: "2", contents: "", unit: "l", label: "" })).toEqual({
      ok: false,
      error: "Введіть вміст упаковки.",
    });
    expect(packageTotal({ count: "1000000", contents: "10000", unit: "l", label: "" })).toEqual({
      ok: false,
      error: "Загальна кількість завелика.",
    });
    expect(
      packageTotal({ count: "1", contents: "1", unit: "l", label: Str.repeat(257)("x") }),
    ).toEqual({
      ok: false,
      error: "Назва задовга.",
    });
    expect(purchaseButtonLabel({ count: "1", contents: "0", unit: "l", label: "" })).toBe(
      "У кошик",
    );
    expect(purchaseButtonLabel({ count: "12", contents: "1", unit: "l", label: "" })).toBe(
      "У кошик · 12 l",
    );
  });
});
