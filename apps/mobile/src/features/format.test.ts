import { afterEach, describe, expect, test } from "bun:test";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { setLocale } from "../locale";
import {
  formatPacks,
  formatPurchase,
  formatQuantity,
  matchesQuery,
  parseAmount,
  searchKey,
} from "./format";

describe("quantities", () => {
  test("format Czech decimals and leave unmeasured needs blank", () => {
    expect(formatQuantity({ amount: 1.5, unit: "kg" })).toBe("1,5 kg");
    expect(formatQuantity({ amount: 3, unit: "" })).toBe("3");
    expect(formatQuantity({ amount: null, unit: "" })).toBe("");
    expect(Str.replaceAll(/\s/gu, " ")(formatQuantity({ amount: 1500, unit: "g" }))).toBe(
      "1 500 g",
    );
  });

  test("show a package name with the total it stands for", () => {
    expect(formatPurchase({ amount: 12, unit: "l", label: "12 × 1 l" })).toBe("12 × 1 l · 12 l");
    expect(formatPurchase({ amount: 1, unit: "l" })).toBe("1 l");
    expect(formatPurchase({ amount: null, unit: "", label: "Karton" })).toBe("Karton");
  });

  test("show counted packs with the size of one pack", () => {
    const pack = { amount: 0.5, unit: "kg" };
    expect(formatPacks({ count: 2, pack })).toBe("2 × 0,5 kg");
    expect(formatPurchase({ amount: 2, unit: "balení", pack })).toBe("2 × 0,5 kg");
    expect(formatPurchase({ amount: 2, unit: "balení" })).toBe("2 balení");
    // A legacy unmeasured purchase has no count to multiply.
    expect(formatPurchase({ amount: null, unit: "balení", pack })).toBe("");
  });

  test("parse typed amounts and keep invalid drafts", () => {
    expect(parseAmount("")).toEqual(Option.some(null));
    expect(parseAmount(" 1,5 ")).toEqual(Option.some(1.5));
    expect(parseAmount("1 500")).toEqual(Option.some(1500));
    expect(Option.isNone(parseAmount("abc"))).toBe(true);
    expect(Option.isNone(parseAmount("-1"))).toBe(true);
    expect(Option.isNone(parseAmount("2e9"))).toBe(true);
  });

  test("search ignores case and diacritics", () => {
    expect(searchKey(" Mléko ")).toBe("mleko");
    expect(matchesQuery("mle")("Mléko")).toBe(true);
    expect(matchesQuery("")("Chléb")).toBe(true);
    expect(matchesQuery("rýž")("Chléb")).toBe(false);
  });
});

describe("Ukrainian quantities", () => {
  afterEach(() => setLocale("cs"));

  test("use the active language's decimal comma and grouping", () => {
    setLocale("uk");
    expect(formatQuantity({ amount: 1.5, unit: "kg" })).toBe("1,5 kg");
    expect(Str.replaceAll(/\s/gu, " ")(formatQuantity({ amount: 1500, unit: "g" }))).toBe(
      "1 500 g",
    );
  });
});
