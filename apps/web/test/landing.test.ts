import { expect, test } from "bun:test";
import { renderLanding } from "../landing";
import { wordmarkSource } from "../wordmark";

const viewportMeta =
  /<meta\s+name="viewport"\s+content="width=device-width, initial-scale=1, interactive-widget=resizes-content"\s*\/>/u;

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
  expect(cs).toContain(`src="${wordmarkSource("cs")}"`);
  expect(uk).toContain(`src="${wordmarkSource("uk")}"`);
  for (const html of [uk, cs]) {
    expect(html).toContain('href="/app"');
    expect(html).toContain('href="/?install=android"');
    expect(html).toMatch(viewportMeta);
    expect(html).not.toContain("user-scalable=no");
    expect(html).not.toContain("maximum-scale=");
    expect(html).not.toContain("{{");
  }
  expect(() => renderLanding("uk")("{{typo}}")).toThrow("Missing landing translation");
});
