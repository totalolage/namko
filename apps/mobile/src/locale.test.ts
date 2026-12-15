import { afterEach, expect, test } from "bun:test";
import { locale, localeTag, setLocale, subscribeLocale, t } from "./locale";

afterEach(() => setLocale("cs"));

test("copy follows the active language at call time and starts in Czech", () => {
  expect(locale()).toBe("cs");
  expect(t("Zpět", "Назад")).toBe("Zpět");
  expect(localeTag()).toBe("cs-CZ");
  setLocale("uk");
  expect(t("Zpět", "Назад")).toBe("Назад");
  expect(localeTag()).toBe("uk-UA");
});

test("subscribers hear each real change once and stop after unsubscribing", () => {
  const heard: string[] = [];
  const stop = subscribeLocale(() => heard.push(locale()));
  setLocale("cs");
  setLocale("uk");
  setLocale("uk");
  setLocale("cs");
  stop();
  setLocale("uk");
  expect(heard).toEqual(["uk", "cs"]);
});
