import { expect, test } from "bun:test";
import { renderLanding } from "../landing";

test("the first document is localized without running client JavaScript", async () => {
  const template = await Bun.file(new URL("../index.html", import.meta.url)).text();
  const uk = renderLanding("uk")(template);
  expect(uk).toContain('<html lang="uk">');
  expect(uk).toContain("<title>Нямко");
  expect(uk).toContain("Ми з Україною");
  expect(uk).toContain("Завантажити для Android");
  expect(uk).toContain("Čeština");
  expect(uk).toContain('lang="cs" id="language"');
  expect(uk).not.toContain("Ňamko");
  const cs = renderLanding("cs")(template);
  expect(cs).toContain('<html lang="cs">');
  expect(cs).toContain("Stojíme při Ukrajině");
  expect(cs).toContain("Українська");
  for (const html of [uk, cs]) {
    expect(html).toContain('href="/app"');
    expect(html).toContain('href="/?install=android"');
    expect(html).not.toContain("{{");
  }
  expect(() => renderLanding("uk")("{{typo}}")).toThrow("Missing landing translation");
});
