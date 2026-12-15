import { expect, test } from "bun:test";
import {
  choiceLabel,
  conflictTitle,
  preferredLocale,
  requestLocale,
  translate,
} from "../src/locale";

test("language negotiation respects weights, ties, explicit exclusions and regional tags", () => {
  for (const [header, expected] of [
    ["", "cs"],
    ["en-GB, de, ru", "cs"],
    ["en-US,UK-ua,cs", "uk"],
    ["cs-CZ, uk", "cs"],
    ["uk;q=0, cs;q=0", "cs"],
    ["de, cs;q=0", "uk"],
    ["cs;q=0.2,uk-UA; Q=0.75", "uk"],
    ["uk;q=0.7,cs;q=0.70", "uk"],
    ["uk-UA;q=0,uk;q=1.000,cs;q=0.9", "uk"],
    ["uk;q=1.1, ukx, uk;q=-1", "cs"],
    ["cs;q=0, *", "uk"],
    ["*, uk;q=0", "cs"],
    ["*;q=0.1, uk;q=0.4", "uk"],
  ] satisfies [string, "uk" | "cs"][]) {
    expect(preferredLocale(header)).toBe(expected);
  }
});

test("only an exact language cookie overrides the request", () => {
  expect(requestLocale({ cookie: "x=1; namko-locale=uk; y=2", languages: "cs" })).toBe("uk");
  expect(requestLocale({ cookie: "namko-locale=cs", languages: "uk-UA" })).toBe("cs");
  expect(requestLocale({ cookie: "other-namko-locale=uk; namko-locale=ukx", languages: "" })).toBe(
    "cs",
  );
});

test("protocol choices have local labels and household descriptions remain verbatim", () => {
  const title = "Koupili jste totéž?";
  const buy = { description: title, choices: ["Jeden nákup", "Oba nákupy"] };
  expect(conflictTitle("cs", buy)).toBe(title);
  expect(conflictTitle("uk", buy)).toBe("Ви купили те саме?");
  expect(conflictTitle("uk", { description: title, choices: ["Sečíst"] })).toBe(title);
  expect(choiceLabel("cs", "Ponechat")).toBe("Ponechat");
  expect(choiceLabel("uk", "Odečíst nákup")).toBe("Відняти куплене");
  expect(choiceLabel("uk", "other")).toBe("other");
  expect(translate("uk", "Ňamko", "Нямко")).toBe("Нямко");
});
