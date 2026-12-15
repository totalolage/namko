import { afterEach, expect, test } from "bun:test";
import { type Locale, locale, setLocale } from "../../locale";
import {
  chooseLocale,
  initialLocale,
  type LocaleStore,
  parseLocale,
  restoreLocale,
} from "./preference";

afterEach(() => setLocale("cs"));

const store = (saved: Locale | undefined, device: string) => {
  const writes: Locale[] = [];
  const value: LocaleStore = {
    saved: () => saved,
    save: (next) => writes.push(next),
    device: () => device,
  };
  return { value, writes };
};

test("a saved choice wins over the device language", () => {
  expect(initialLocale(store("cs", "uk-UA").value)).toBe("cs");
  expect(initialLocale(store("uk", "cs-CZ").value)).toBe("uk");
});

test("without a choice the device language picks and anything else is Czech", () => {
  const cases = [
    ["uk-UA", "uk"],
    ["uk", "uk"],
    ["cs-CZ", "cs"],
    ["en-US", "cs"],
    ["ru-UA", "cs"],
    ["", "cs"],
  ] as const;
  for (const [device, expected] of cases) {
    expect(initialLocale(store(undefined, device).value)).toBe(expected);
  }
});

test("restoring applies the starting language and choosing switches and persists", () => {
  const device = store(undefined, "uk-UA");
  restoreLocale(device.value);
  expect(locale()).toBe("uk");
  expect(device.writes).toEqual([]);
  chooseLocale(device.value)("cs");
  expect(locale()).toBe("cs");
  expect(device.writes).toEqual(["cs"]);
});

test("only the two known values read back as a choice", () => {
  expect(parseLocale("cs")).toBe("cs");
  expect(parseLocale("uk")).toBe("uk");
  for (const value of [null, undefined, "", "UK", "en", "uk-UA"])
    expect(parseLocale(value)).toBeUndefined();
});
