import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { tinyJpegBytes } from "./helpers";

async function serveIllustration(page: Page) {
  const sha256 = "b".repeat(64);
  await page.route("**/api/enrichment?*", (route) =>
    route.fulfill({
      json: {
        revision: 1,
        locales: ["cs", "uk"],
        translations: {},
        entities: {
          "recipe:recipe-bramboraky": {
            conceptId: "potatoes",
            source: "auto",
            status: "ready",
            sharedCount: 1,
          },
        },
        concepts: {
          potatoes: {
            id: "potatoes",
            kind: "recipe",
            slug: "potatoes",
            variants: { hero: { sha256, contentType: "image/jpeg", width: 1, height: 1 } },
          },
        },
      },
    }),
  );
  await page.route(`**/api/enrichment/blobs/${sha256}`, (route) =>
    route.fulfill({ contentType: "image/jpeg", body: Buffer.from(tinyJpegBytes) }),
  );
}

declare global {
  var photoFrames: { prepared?: boolean; moving: boolean; arrived: boolean; missing: boolean };
}

async function observeHandoff(page: Page, destination: string) {
  await page.evaluate((target) => {
    const frames = { moving: false, arrived: false, missing: false };
    globalThis.photoFrames = frames;
    const loaded = (element: Element | null) => {
      const image = element?.querySelector("img");
      return image?.complete === true && image.naturalWidth > 0;
    };
    const sample = () => {
      const overlay = document.querySelector('[data-testid="recipe-flight-photo"]');
      if (overlay?.parentElement && getComputedStyle(overlay.parentElement).opacity === "1") {
        frames.moving = true;
        if (!loaded(overlay)) frames.missing = true;
      } else if (frames.moving === true) {
        frames.arrived = true;
        if (!loaded(document.querySelector(target))) frames.missing = true;
        return;
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }, destination);
}

async function expectHandoff(page: Page) {
  await page.waitForFunction(() => globalThis.photoFrames.arrived);
  expect(await page.evaluate(() => globalThis.photoFrames.missing)).toBe(false);
}

test("a generated recipe picture is visible throughout both flights and on the first frame after landing", async ({
  connectedPage: page,
  household,
  origin,
}) => {
  await household.seedBramboraky({ recipePhoto: false, potatoPhoto: false });
  await serveIllustration(page);
  await page.setViewportSize({ width: 390, height: 810 });
  await page.goto(`${origin}/app/`);
  await page.getByRole("tab", { name: "Kuchařka" }).click();
  const card = page.getByRole("link", { name: "Bramboráky", exact: true });
  await expect(card.locator('img[alt="Fotka receptu"]')).toBeVisible();
  await observeHandoff(page, '[data-testid="recipe-hero"]');
  await card.click();
  await expectHandoff(page);
  await observeHandoff(page, '[aria-label="Bramboráky"]');
  await page.getByRole("link", { name: "Zpět" }).click();
  await expectHandoff(page);
});

test("a slow overlay decode skips motion without showing dots on the recipe screen", async ({
  connectedPage: page,
  household,
  origin,
}) => {
  await household.seedBramboraky({ recipePhoto: false, potatoPhoto: false });
  await serveIllustration(page);
  await page.goto(`${origin}/app/`);
  await page.getByRole("tab", { name: "Kuchařka" }).click();
  const card = page.getByRole("link", { name: "Bramboráky", exact: true });
  await expect(card.locator('img[alt="Fotka receptu"]')).toBeVisible();
  await page.evaluate(() => {
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = async function delayedDecode() {
      await new Promise<void>((resolve) => setTimeout(resolve, 600));
      return decode.call(this);
    };
    globalThis.photoFrames = { moving: false, arrived: false, missing: false };
    const observer = new MutationObserver(() => {
      const overlay = document.querySelector('[data-testid="recipe-flight-photo"]');
      if (overlay !== null) globalThis.photoFrames.prepared = true;
      if (overlay?.parentElement && getComputedStyle(overlay.parentElement).opacity === "1") {
        globalThis.photoFrames.moving = true;
      }
      const hero = document.querySelector('[data-testid="recipe-hero"]');
      if (hero === null) return;
      globalThis.photoFrames.missing = hero.querySelector("img") === null;
      globalThis.photoFrames.arrived = true;
      observer.disconnect();
    });
    observer.observe(document.body, { subtree: true, childList: true });
  });
  await card.click();
  await expectHandoff(page);
  expect(await page.evaluate(() => globalThis.photoFrames.prepared)).toBe(true);
  expect(await page.evaluate(() => globalThis.photoFrames.moving)).toBe(false);
  await expect(page.getByTestId("recipe-hero").locator("img")).toBeVisible();
});

test("desktop editor sends the displayed illustration only when adjusting a recipe", async ({
  connectedPage: page,
  household,
  origin,
}) => {
  await household.seedBramboraky({ recipePhoto: false, potatoPhoto: false });
  await serveIllustration(page);
  const endpoint = "**/api/enrichment/regenerate";
  await page.route(endpoint, (route) => route.fulfill({ status: 202, json: { queued: true } }));
  await page.goto(`${origin}/?desktop=1`);
  await page.getByRole("button", { name: "Kuchařka", exact: true }).click();
  await page.getByRole("button", { name: "Bramboráky", exact: true }).click();
  await page.getByRole("button", { name: "Upravit", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Upravit recept" });
  const image = page.getByRole("dialog", { name: "Obrázek receptu" });
  for (const adjust of [true, false]) {
    await editor.getByRole("button", { name: "Upravit obrázek" }).click();
    const label = adjust ? "Upravit obrázek" : "Přegenerovat obrázek";
    await image.getByRole("radio", { name: label }).check();
    const instructions = adjust ? "Přidat pažitku" : "Modrý talíř";
    await image.getByRole("textbox").fill(`  ${instructions}  `);
    const request = page.waitForRequest(endpoint);
    await image.getByRole("button", { name: label }).click();
    const body = {
      membership: expect.any(String),
      entityKind: "recipe",
      entityId: "recipe-bramboraky",
      instructions,
    };
    expect((await request).postDataJSON()).toEqual(
      adjust ? { ...body, referenceSha256: "b".repeat(64) } : body,
    );
    await expect(image).toBeHidden();
    await expect(editor.getByText("Nový obrázek je ve frontě.", { exact: false })).toBeVisible();
  }
});

test("desktop recipe rename survives reload while an image request is pending", async ({
  connectedPage: page,
  household,
  origin,
}) => {
  await household.seedBramboraky();
  const endpoint = "**/api/enrichment/regenerate";
  await page.route(endpoint, () => {
    // Leave the image request unanswered until navigation aborts it.
  });
  await page.goto(`${origin}/?desktop=1`);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Kuchařka").click();
  await button("Bramboráky").click();
  await button("Upravit").click();
  const editor = page.getByRole("dialog", { name: "Upravit recept" });
  const image = page.getByRole("dialog", { name: "Obrázek receptu" });
  await editor.getByRole("button", { name: "Přegenerovat obrázek" }).click();
  const pending = page.waitForRequest(endpoint);
  await image.getByRole("button", { name: "Přegenerovat obrázek" }).click();
  await pending;
  await image.getByRole("button", { name: "Zrušit" }).click();
  await editor.getByLabel("Název jídla", { exact: true }).fill("Křupavé bramboráky");
  await editor.getByRole("button", { name: "Zavřít", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Křupavé bramboráky" })).toBeVisible();
  await page.reload();
  await button("Kuchařka").click();
  await expect(button("Křupavé bramboráky")).toBeVisible();
});
