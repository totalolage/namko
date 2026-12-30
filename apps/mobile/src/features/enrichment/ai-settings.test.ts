import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import { capDraft, localeLabels, parseCap, spending, withPatch } from "./ai-settings";

const response = (spentMicrousd: number, monthlyCapMicrousd: number) => ({
  settings: { enabled: true, geminiFallback: false, monthlyCapMicrousd, locales: ["cs"] },
  month: "2026-12",
  spentMicrousd,
});

test("a limit is a whole number of cents typed with a point or a comma", () => {
  expect(parseCap("10")).toBe(10_000_000);
  expect(parseCap(" 0,29 ")).toBe(290_000);
  expect(parseCap("5.5")).toBe(5_500_000);
  expect(parseCap("0")).toBe(0);
  for (const text of ["", "-1", "1.234", "5 USD", ".5", "1e3", "x", "9999999999999"])
    expect(parseCap(text)).toBeUndefined();
});

test("the limit can be saved only once it is valid and different", () => {
  const draft = (edit: string | undefined) => capDraft({ saved: 5_000_000, edit });
  expect(draft(undefined)).toEqual({ text: "5.00", invalid: false, change: undefined });
  expect(draft("5,0")).toEqual({ text: "5,0", invalid: false, change: undefined });
  expect(draft("10")).toEqual({ text: "10", invalid: false, change: 10_000_000 });
  expect(draft("0")).toEqual({ text: "0", invalid: false, change: 0 });
  expect(draft("")).toEqual({ text: "", invalid: true, change: undefined });
});

test("spending fills the bar until the limit is reached", () => {
  expect(spending(response(420_000, 5_000_000))).toEqual({
    reached: false,
    fraction: 0.084,
    spent: "$0.42",
    cap: "$5.00",
  });
  expect(spending(response(5_000_000, 5_000_000))).toMatchObject({ reached: true, fraction: 1 });
  expect(spending(response(7_000_000, 5_000_000))).toMatchObject({ reached: true, fraction: 1 });
  expect(spending(response(0, 0))).toMatchObject({ reached: true, fraction: 1 });
});

test("translation locales use their own names and unknown ones their code", () => {
  expect(localeLabels(["cs", "uk", "de"])).toEqual(["Čeština · cs", "Українська · uk", "de"]);
});

test("a switch shows its requested position while saving and the saved one afterwards", () => {
  const data = response(0, 1);
  expect(withPatch({ data, patch: { enabled: false } })).toEqual({
    enabled: false,
    geminiFallback: false,
  });
  expect(withPatch({ data, patch: { geminiFallback: true } }).geminiFallback).toBe(true);
  const saved = Arr.map([undefined, { monthlyCapMicrousd: 2 }], (patch) =>
    withPatch({ data, patch }),
  );
  expect(saved).toEqual(Arr.makeBy(2, () => ({ enabled: true, geminiFallback: false })));
});
