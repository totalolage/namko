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
  isPackRow,
  packageDraft,
  packageTotal,
  packButtonLabel,
  packChoices,
  packDraft,
  packFormState,
  packPurchase,
  packSelected,
  packSize,
  packSizeBlank,
  packSizeSelected,
  parseCount,
  purchaseButtonLabel,
  purchaseOptions,
  sizeFromParams,
  stepCount,
  tap,
  withPackSize,
} from "./purchase";

const makeBuy = (overrides: Partial<Row["sizes"][number]> & Partial<Buy> = {}) => ({
  v: 1 as const,
  id: "b1",
  membership: "f",
  trip: 0,
  at: 1,
  kind: "buy" as const,
  item: "milk",
  unit: "l",
  purchase: "p1",
  ...overrides,
  amount: overrides.amount ?? 1,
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

  test("tap records listed outstanding amount for measured rows and returns undefined for unmeasured rows", () => {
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
    expect(tap(ids("u"))(milkRow({ due: null, unit: "", amount: null, usual }))).toBeUndefined();
    expect(tap(ids("z"))(milkRow({ due: 0 }))).toBeUndefined();
  });

  test("usual choices show total and distinct label without repeated info or remaining tags", () => {
    const row = milkRow({
      due: 3,
      usual: [
        makeBuy({ amount: 2, unit: "l", label: "2 × 1 l", purchase: "p1" }),
        makeBuy({ amount: 12, unit: "l", label: "12 × 1 l", purchase: "p2" }),
        makeBuy({ amount: 1, unit: "l", label: "1 l", purchase: "p3" }),
        makeBuy({ amount: 0.5, unit: "l", purchase: "p4" }),
      ],
    });
    const options = purchaseOptions(ids("o"))(row);
    expect(Arr.map(options.usual, (o) => ({ title: o.title, detail: o.detail }))).toEqual([
      { title: "2 l", detail: "2 × 1 l" },
      { title: "12 l", detail: "12 × 1 l" },
      { title: "1 l", detail: "" },
      { title: "0,5 l", detail: "" },
    ]);
    expect(options.planned).toEqual({
      key: "planned",
      title: "3 l",
      detail: "Podle seznamu",
      intent: { kind: "buy", item: "milk", unit: "l", amount: 3, purchase: "o-5" },
    });
    expect(purchaseOptions(ids("z"))(milkRow({ due: 0 })).planned).toBeUndefined();
    expect(
      purchaseOptions(ids("n"))(milkRow({ due: null, amount: null, unit: "" })).planned,
    ).toBeUndefined();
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
      ],
    });
    const packs = earlierPacks(row);
    expect(Arr.map(packs, (p) => p.label)).toEqual(["0,5 l", "1 l", "12 × 1 l", "Plato · 12 ks"]);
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
    expect(sizeFromParams({ amount: "", sizeUnit: "", label: "Karton" })).toBeUndefined();
    expect(sizeFromParams({ amount: "", sizeUnit: "" })).toBeUndefined();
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
    expect(packageTotal({ count: "1", contents: "", unit: "l", label: "" })).toEqual({
      ok: false,
      error: "Zadejte obsah balení.",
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

describe("pack needs", () => {
  afterEach(() => setLocale("cs"));
  const packs = (overrides: Partial<Row> = {}) =>
    milkRow({ unit: "balení", amount: 2, due: 2, ...overrides });

  test("only rows counted in packs ask before ticking", () => {
    expect(isPackRow(packs())).toBe(true);
    expect(isPackRow(milkRow())).toBe(false);
    expect(isPackRow(milkRow({ unit: "ks" }))).toBe(false);
    expect(tap(ids("p"))(packs())).toBeUndefined();
    expect(tap(ids("p"))(milkRow({ unit: "ks", due: 4 }))).toMatchObject({ amount: 4, unit: "ks" });
  });

  test("the draft starts from whole packs still needed and the latest known size", () => {
    expect(packDraft([])(packs())).toEqual({ count: "2", contents: "", unit: "" });
    expect(packDraft([])(packs({ due: 0.4 }))).toEqual({ count: "1", contents: "", unit: "" });
    expect(packDraft([])(packs({ due: 2.2 })).count).toBe("3");
    expect(packDraft([])(packs({ due: 0, amount: 4 })).count).toBe("4");
    expect(packDraft([])(packs({ due: null, amount: null })).count).toBe("1");
    expect(packDraft([])(packs({ due: 5e9, amount: 5e9 })).count).toBe("1");
    const sizes = [
      { amount: 0.5, unit: "kg" },
      { amount: 1, unit: "kg" },
    ];
    expect(packDraft(sizes)(packs())).toEqual({ count: "2", contents: "0,5", unit: "kg" });
  });

  test("cups ask for their size, starting in millilitres when none is known", () => {
    const cups = packs({ unit: "kelímek", amount: 1, due: 1 });
    expect(isPackRow(cups)).toBe(true);
    expect(tap(ids("p"))(cups)).toBeUndefined();
    expect(packDraft([])(cups)).toEqual({ count: "1", contents: "", unit: "ml" });
    expect(packDraft([{ amount: 150, unit: "g" }])(cups)).toEqual({
      count: "1",
      contents: "150",
      unit: "g",
    });
  });

  test("a prefilled cup unit reports nothing until a size is typed", () => {
    const open = { count: "1", contents: "", unit: "ml", counted: "kelímek", error: "" };
    expect(packFormState(open)).toEqual({
      fault: "",
      label: "Do košíku",
      canBuy: false,
      canSkip: true,
    });
    expect(packFormState({ ...open, unit: "" }).fault).toBe("");
    expect(packFormState({ ...open, unit: "g" }).fault).toBe("Zadejte obsah kelímku.");
    expect(packFormState({ ...open, contents: "0" }).fault).toBe("Obsah musí být větší než nula.");
    expect(packFormState({ ...open, contents: "200" })).toEqual({
      fault: "",
      label: "Do košíku · 1 × 200 ml",
      canBuy: true,
      canSkip: true,
    });
    for (const unit of ["kelímek", "balení"])
      expect(packFormState({ ...open, contents: "1", unit })).toMatchObject({
        fault: "Obsah kelímku potřebuje jinou jednotku.",
        canBuy: false,
      });
    // Packs prefill no unit, so a lone unit there was typed.
    expect(packSizeBlank({ contents: "", unit: "ml" })).toBe(false);
    // A pack can still hold cups.
    expect(packSize({ contents: "4", unit: "kelímek" }).ok).toBe(true);
    setLocale("uk");
    expect(packFormState({ ...open, unit: "g" }).fault).toBe("Введіть вміст стаканчика.");
  });

  test("buying cups keeps the unit of the row, sized or skipped", () => {
    const row = packs({ unit: "kelímek", amount: 1, due: 1 });
    const draft = { count: "2", contents: "200", unit: "ml" };
    const value = {
      kind: "buy" as const,
      item: "milk",
      unit: "kelímek",
      amount: 2,
      purchase: "p-1",
    };
    expect(packPurchase({ row, draft, sized: true, id: ids("p") })).toEqual({
      ok: true,
      value: { ...value, pack: { amount: 200, unit: "ml" } },
    });
    expect(packPurchase({ row, draft, sized: false, id: ids("p") })).toEqual({ ok: true, value });
    expect(
      packPurchase({ row, draft: { ...draft, unit: "kelímek" }, sized: true, id: ids("p") }),
    ).toEqual({ ok: false, error: "Obsah kelímku potřebuje jinou jednotku." });
  });

  test("known sizes fill the size fields and show which one is typed", () => {
    const sizes = [
      { amount: 0.5, unit: "kg" },
      { amount: 400, unit: "g" },
    ];
    const choices = packChoices(sizes);
    expect(Arr.map(choices, (choice) => choice.label)).toEqual(["0,5 kg", "400 g"]);
    expect(new Set(Arr.map(choices, (choice) => choice.key)).size).toBe(2);
    const draft = withPackSize({ amount: 400, unit: "g" })({ count: "3", contents: "", unit: "" });
    expect(draft).toEqual({ count: "3", contents: "400", unit: "g" });
    expect(packSizeSelected({ amount: 400, unit: "g" })(draft)).toBe(true);
    expect(packSizeSelected({ amount: 0.5, unit: "kg" })(draft)).toBe(false);
    expect(packSizeSelected({ amount: 400, unit: "g" })({ contents: "400", unit: "ml" })).toBe(
      false,
    );
    expect(packSizeSelected({ amount: 400, unit: "g" })({ contents: "x", unit: "g" })).toBe(false);
    expect(packSizeBlank({ contents: " ", unit: "" })).toBe(true);
    expect(packSizeBlank({ contents: "", unit: "g" })).toBe(false);
    expect(packSizeBlank(draft)).toBe(false);
  });

  test("a size needs a positive amount and a unit other than packs", () => {
    const fail = (contents: string, unit: string) => {
      const checked = packSize({ contents, unit });
      return checked.ok ? "" : checked.error;
    };
    expect(packSize({ contents: " 0,5 ", unit: " kg " })).toEqual({
      ok: true,
      value: { amount: 0.5, unit: "kg" },
    });
    expect(packSize({ contents: "500", unit: "G", units: ["g", "kg"] })).toEqual({
      ok: true,
      value: { amount: 500, unit: "g" },
    });
    expect(fail("hodně", "g")).toBe("Obsah musí být číslo.");
    expect(fail("", "g")).toBe("Zadejte obsah balení.");
    expect(fail("0", "g")).toBe("Obsah musí být větší než nula.");
    expect(fail("1", " ")).toBe("Zadejte jednotku obsahu.");
    expect(fail("1", "balení")).toBe("Obsah balení potřebuje jinou jednotku.");
    expect(fail("1", Str.repeat(257)("x"))).toBe("Název jednotky je příliš dlouhý.");
    setLocale("uk");
    expect(fail("hodně", "g")).toBe("Вміст має бути числом.");
    expect(fail("", "g")).toBe("Введіть вміст упаковки.");
    expect(fail("0", "g")).toBe("Вміст має бути більшим за нуль.");
    expect(fail("1", "")).toBe("Введіть одиницю вмісту.");
    expect(fail("1", "balení")).toBe("Вміст упаковки потребує іншої одиниці.");
    expect(fail("1", Str.repeat(257)("x"))).toBe("Назва одиниці задовга.");
  });

  test("the purchase is the count in packs, with the size only when it is kept", () => {
    const draft = { count: "3", contents: "400", unit: "g" };
    expect(packPurchase({ row: packs(), draft, sized: true, id: ids("p") })).toEqual({
      ok: true,
      value: {
        kind: "buy",
        item: "milk",
        unit: "balení",
        amount: 3,
        purchase: "p-1",
        pack: { amount: 400, unit: "g" },
      },
    });
    // Skipping ignores whatever was typed as the size, even when it is invalid.
    for (const skipped of [draft, { count: "3", contents: "x", unit: "" }])
      expect(packPurchase({ row: packs(), draft: skipped, sized: false, id: ids("p") })).toEqual({
        ok: true,
        value: { kind: "buy", item: "milk", unit: "balení", amount: 3, purchase: "p-1" },
      });
    for (const sized of [true, false])
      expect(
        packPurchase({ row: packs(), draft: { ...draft, count: "1,5" }, sized, id: ids("p") }),
      ).toEqual({ ok: false, error: "Počet musí být celé číslo." });
    expect(
      packPurchase({ row: packs(), draft: { ...draft, unit: "" }, sized: true, id: ids("p") }),
    ).toEqual({ ok: false, error: "Zadejte jednotku obsahu." });
    expect(
      packPurchase({
        row: packs(),
        draft: { ...draft, unit: "gramy" },
        sized: true,
        id: ids("p"),
        units: ["g"],
      }),
    ).toMatchObject({ ok: true, value: { pack: { amount: 400, unit: "g" } } });
    setLocale("uk");
    expect(
      packPurchase({ row: packs(), draft: { ...draft, count: "0" }, sized: false, id: ids("p") }),
    ).toEqual({ ok: false, error: "Кількість має бути цілим числом." });
  });

  test("the button shows count × size only once both are valid", () => {
    expect(packButtonLabel({ count: "2", contents: "0,5", unit: "kg" })).toBe(
      "Do košíku · 2 × 0,5 kg",
    );
    expect(packButtonLabel({ count: "2", contents: "", unit: "" })).toBe("Do košíku");
    expect(packButtonLabel({ count: "x", contents: "1", unit: "kg" })).toBe("Do košíku");
    expect(packButtonLabel({ count: "2", contents: "500", unit: "gramy", units: ["g"] })).toBe(
      "Do košíku · 2 × 500 g",
    );
    setLocale("uk");
    expect(packButtonLabel({ count: "1", contents: "1", unit: "l" })).toBe("У кошик · 1 × 1 l");
  });

  test("the sheet reports a typed mistake but not a size left blank", () => {
    const blank = { count: "2", contents: "", unit: "", error: "" };
    expect(packFormState(blank)).toEqual({
      fault: "",
      label: "Do košíku",
      canBuy: false,
      canSkip: true,
    });
    expect(packFormState({ ...blank, error: "Nepodařilo se uložit." }).fault).toBe(
      "Nepodařilo se uložit.",
    );
    expect(packFormState({ ...blank, contents: "500" })).toMatchObject({
      fault: "Zadejte jednotku obsahu.",
      canBuy: false,
      canSkip: true,
    });
    expect(packFormState({ ...blank, contents: "500", unit: "gramy", units: ["g"] })).toEqual({
      fault: "",
      label: "Do košíku · 2 × 500 g",
      canBuy: true,
      canSkip: true,
    });
    expect(packFormState({ ...blank, count: "", contents: "500", unit: "g" })).toEqual({
      fault: "Počet musí být celé číslo.",
      label: "Do košíku",
      canBuy: false,
      canSkip: false,
    });
  });
});
