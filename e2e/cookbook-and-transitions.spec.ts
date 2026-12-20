import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import {
  expectBowlPlaceholder,
  expectNoHorizontalOverflow,
  expectRecipeHero,
  potatoNeed,
  potatoSlider,
  type RectJson,
  requireBox,
  seasoningNeed,
} from "./helpers";

async function expectAboveCounter(page: Page, dish: string, mark: Locator): Promise<void> {
  const control = await requireBox(
    page.getByRole("button", { name: `Zvýšit ${dish}`, exact: true }),
    `increase button for ${dish}`,
  );
  const indicator = await requireBox(mark, `photo indicator for ${dish}`);
  expect(indicator.y + indicator.height).toBeLessThanOrEqual(control.y);
}

async function expectRecipeReturn(page: Page, card: RectJson): Promise<void> {
  const photo = page.getByTestId("recipe-flight-photo");
  await expect(photo).toHaveCount(0);
  await page.getByRole("link", { name: "Zpět" }).click();
  // Observe the moving photo itself, before the static card replaces it.
  await page.waitForFunction((target) => {
    const box = document
      .querySelector('[data-testid="recipe-flight-photo"]')
      ?.getBoundingClientRect();
    if (box === undefined) return false;
    return (
      Math.abs(box.x - target.x) < 3 &&
      Math.abs(box.y - target.y) < 3 &&
      Math.abs(box.width - target.width) < 3 &&
      Math.abs(box.height - target.height) < 3
    );
  }, card);
  await expect(photo).toHaveCount(0);
}

async function expectIngredientsSlide(page: Page, open: () => Promise<void>): Promise<void> {
  await page.evaluate(() => {
    globalThis.namkoIngredientsSlide = { minY: 0, clipped: false };
    const sample = () => {
      const node = document.querySelector('[data-testid="recipe-ingredients"]');
      if (node !== null && globalThis.namkoIngredientsSlide !== undefined) {
        const y = new DOMMatrix(getComputedStyle(node).transform).m42;
        if (y < globalThis.namkoIngredientsSlide.minY) globalThis.namkoIngredientsSlide.minY = y;
        if (
          node.parentElement !== null &&
          getComputedStyle(node.parentElement).overflow === "hidden"
        ) {
          globalThis.namkoIngredientsSlide.clipped = true;
        }
      }
      if (node === null || new DOMMatrix(getComputedStyle(node).transform).m42 !== 0) {
        requestAnimationFrame(sample);
      }
    };
    requestAnimationFrame(sample);
  });
  await open();
  await page.waitForFunction(() => {
    const node = document.querySelector('[data-testid="recipe-ingredients"]');
    return (
      node !== null &&
      Number(getComputedStyle(node).opacity) === 1 &&
      new DOMMatrix(getComputedStyle(node).transform).m42 === 0 &&
      node.parentElement !== null &&
      getComputedStyle(node.parentElement).overflow !== "hidden"
    );
  });
  const slide = await page.evaluate(() => globalThis.namkoIngredientsSlide);
  expect(slide?.minY, `Ingredients must slide down: ${JSON.stringify(slide)}`).toBeLessThan(-5);
  expect(slide?.clipped, `Ingredients must be clipped at hero edge: ${JSON.stringify(slide)}`).toBe(
    true,
  );
}

async function expectTitleHandoff(page: Page, name: string): Promise<number> {
  const title = page.getByRole("link", { name, exact: true });
  const back = page.getByRole("link", { name: "Zpět" });
  const flight = page.getByTestId("recipe-flight-heading");
  const heading = page.getByRole("heading", { name, exact: true });
  await expect(title).toBeVisible();
  await page.evaluate(() => {
    // Normalize the line boxes so translation and scale never affect the comparison.
    globalThis.namkoTitleLines = (node: Element) => {
      const box = node.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(node);
      return Array.from(range.getClientRects(), (line): [number, number] => [
        (line.left - box.left) / box.width,
        line.width / box.width,
      ]);
    };
  });

  const capture = async (control: Locator) => {
    await page.evaluate(() => {
      globalThis.namkoFramesOfTitle = [];
      const sample = () => {
        const layer = document.querySelector('[data-testid="recipe-flight-heading"]');
        const child = layer?.firstElementChild ?? null;
        if (
          layer !== null &&
          child !== null &&
          Number(getComputedStyle(layer).opacity) === 1 &&
          globalThis.namkoTitleLines !== undefined
        ) {
          globalThis.namkoFramesOfTitle?.push(globalThis.namkoTitleLines(child));
        }
        if (layer !== null || (globalThis.namkoFramesOfTitle?.length ?? 0) === 0) {
          requestAnimationFrame(sample);
        }
      };
      sample();
    });
    await control.click();
    await page.waitForFunction(() => (globalThis.namkoFramesOfTitle?.length ?? 0) > 0);
    await expect(flight).toHaveCount(0);
    return page.evaluate(() => globalThis.namkoFramesOfTitle ?? []);
  };

  const open = await capture(title);
  const expected = await heading.evaluate((node) => globalThis.namkoTitleLines?.(node) ?? []);
  const close = await capture(back);
  expect(expected.length).toBeGreaterThan(0);

  for (const lines of [open.at(-1) ?? [], close[0] ?? []]) {
    expect(lines, `Title line count mismatch for ${name}`).toHaveLength(expected.length);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const target = expected[i];
      expect(line).toBeDefined();
      expect(target).toBeDefined();
      expect(Math.abs((line?.[0] ?? 0) - (target?.[0] ?? 0))).toBeLessThanOrEqual(0.005);
      expect(Math.abs((line?.[1] ?? 0) - (target?.[1] ?? 0))).toBeLessThanOrEqual(0.005);
    }
  }
  return expected.length;
}

test.describe("cookbook, plan controls and shared-element transitions", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("steps batch multipliers, filters planned dishes and checks kitchen stock", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.seedBramboraky();
    await household.push([{ kind: "recipe", recipe: "recipe-rizoto", base: "", name: "Rizoto" }]);

    await page.goto(`${origin}/app/`);
    await page.getByRole("tab", { name: "Kuchařka" }).click();

    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const kitchen = button("Zkontrolovat kuchyni");
    await expect(kitchen, "Empty plan must disable kitchen check").toBeDisabled();

    await button("Přidat Bramboráky do plánu").click();
    const amount = (size: string | number) => button(`Množství Bramboráky, ${size}×`);
    await expect(amount(1)).toBeVisible();

    const plus = button("Zvýšit Bramboráky");
    const card = page.getByRole("link", { name: "Bramboráky", exact: true });
    const image = card.locator('img[alt="Fotka receptu"]');
    await expect(image).toBeVisible();
    const cover = await requireBox(image.locator(".."), "recipe cover");
    const step = await requireBox(plus, "quantity plus button");
    expect(cover.width).toBeGreaterThanOrEqual(130);
    expect(cover.height).toBeGreaterThanOrEqual(75);
    expect(Math.abs(cover.x + cover.width - (step.x + step.width) - 8)).toBeLessThanOrEqual(1);
    expect(Math.abs(cover.y + cover.height - (step.y + step.height) - 8)).toBeLessThanOrEqual(1);

    await plus.click();
    await expect(amount(2)).toBeVisible();
    await plus.click();
    await expect(amount(3)).toBeVisible();
    await expect(plus, "Single batch must cap at 3×").toBeDisabled();

    await page.setViewportSize({ width: 320, height: 640 });
    await button("V plánu (1)").click();
    await expect(page.getByRole("link", { name: "Rizoto" })).toBeHidden();

    await amount(3).click();
    await expectNoHorizontalOverflow(page);
    await button("½×").click();
    await expect(amount("½")).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.getByRole("tab", { name: "Plán", exact: true }).click();
    await expect(page.getByText("Na příští nákup", { exact: true })).toBeVisible();
    await expect(page.getByText("Bramboráky", { exact: true })).toBeVisible();
    await expect(page.getByText("½×", { exact: true })).toBeVisible();

    await page.getByRole("tab", { name: "Kuchařka" }).click();
    await kitchen.click();
    await expect(page.getByRole("heading", { name: "Co doma chybí?" })).toBeVisible();
    await page.getByRole("button", { name: potatoNeed }).click();
    const stock = page.getByRole("slider", { name: potatoSlider });
    await stock.click();
    await expect(page.getByText("Dokoupit", { exact: true })).toBeVisible();
    await expect(page.getByText("1 ks", { exact: true }).first()).toBeVisible();

    await page.getByRole("button", { name: seasoningNeed }).click();
    await expect(page.getByRole("slider"), "To taste must not add a quantity slider").toHaveCount(
      1,
    );
    await expectNoHorizontalOverflow(page);

    await page.getByRole("link", { name: "Zpět" }).click();
    await expect(amount("½")).toBeVisible();
  });

  test("aligns cookbook grid, animates shared-photo flights and ingredients slide-down, and keeps covers read-only", async ({
    connectedPage: page,
    browser,
    household,
    origin,
  }) => {
    await household.seedBramboraky();
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(`${origin}/app/`);
    await page.getByRole("tab", { name: "Kuchařka" }).click();
    await page.getByRole("button", { name: "Přidat Bramboráky do plánu" }).click();
    await expect(page.getByRole("button", { name: "Množství Bramboráky, 1×" })).toBeVisible();

    await page.getByRole("button", { name: "+ Nový recept" }).click();
    await page.getByLabel("Název jídla", { exact: true }).fill("Rizoto");
    await page.getByRole("button", { name: "Uložit recept" }).click();

    const second = page.getByRole("link", { name: "Rizoto", exact: true });
    const placeholder = page.getByRole("button", { name: "Otevřít recept: Rizoto" });
    await expect(placeholder).toBeVisible();

    const first = page.getByRole("link", { name: "Bramboráky", exact: true });
    const firstCover = await requireBox(
      first.locator('img[alt="Fotka receptu"]').locator(".."),
      "first recipe cover",
    );
    const secondCover = await requireBox(placeholder, "second recipe placeholder");
    expect(Math.abs(firstCover.y - secondCover.y)).toBeLessThanOrEqual(1);
    expect(firstCover.x + firstCover.width).toBeLessThanOrEqual(secondCover.x);

    const firstTitle = await requireBox(
      first.getByText("Bramboráky", { exact: true }),
      "Bramboráky title",
    );
    const secondTitle = await requireBox(second, "Rizoto title");
    expect(firstTitle.y + firstTitle.height).toBeLessThanOrEqual(firstCover.y);
    expect(secondTitle.y + secondTitle.height).toBeLessThanOrEqual(secondCover.y);

    await expectBowlPlaceholder(placeholder);

    // Planned dish bowl indicator stays above counter and flies without jumping.
    await page.getByRole("button", { name: "Přidat Rizoto do plánu" }).click();
    await expectAboveCounter(page, "Rizoto", placeholder.locator("svg"));

    const bowl = await requireBox(placeholder.locator("svg"), "planned dish bowl");
    const cover = await requireBox(placeholder, "planned dish cover");
    await page.evaluate(() => {
      globalThis.namkoFirstBowl = undefined;
      const sample = () => {
        const mark = document.querySelector('[data-testid="recipe-flight-photo"] svg');
        if (mark !== null) {
          const rect = mark.getBoundingClientRect();
          globalThis.namkoFirstBowl = {
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
          };
        } else {
          requestAnimationFrame(sample);
        }
      };
      requestAnimationFrame(sample);
    });
    await second.click();
    await page.waitForFunction(() => globalThis.namkoFirstBowl !== undefined);
    const firstBowl = await page.evaluate(() => globalThis.namkoFirstBowl);
    expect(firstBowl).toBeDefined();
    expect(Math.abs((firstBowl?.x ?? 0) - bowl.x)).toBeLessThanOrEqual(1);
    expect(Math.abs((firstBowl?.y ?? 0) - bowl.y)).toBeLessThanOrEqual(1);
    expect(Math.abs((firstBowl?.width ?? 0) - bowl.width)).toBeLessThanOrEqual(1);
    expect(Math.abs((firstBowl?.height ?? 0) - bowl.height)).toBeLessThanOrEqual(1);
    await expectRecipeReturn(page, cover);

    await page.getByRole("button", { name: "Odebrat Rizoto", exact: true }).click();
    await expect(page.getByRole("button", { name: "Přidat Rizoto do plánu" })).toBeVisible();

    // Pending photo-loading dots on a planned dish sit above the counter.
    const freshContext = await browser.newContext({ viewport: { width: 320, height: 640 } });
    const freshErrors: Error[] = [];
    try {
      const fresh = await freshContext.newPage();
      fresh.on("pageerror", (error) => {
        freshErrors.push(error);
      });
      await household.connect(fresh);
      await fresh.route("**/api/photos/**", (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        // Keep the photo download pending until the context closes.
        return new Promise<void>(() => undefined);
      });
      await fresh.goto(`${origin}/app/`);
      await fresh.getByRole("tab", { name: "Kuchařka" }).click();
      const card = fresh.getByRole("link", { name: "Bramboráky", exact: true });
      const dots = card.getByLabel("Načítám fotku…", { exact: true }).locator(":scope > div");
      await expectAboveCounter(fresh, "Bramboráky", dots);
      expect(freshErrors).toEqual([]);
    } finally {
      await freshContext.close();
    }

    await expectIngredientsSlide(page, () => placeholder.click());
    await expect(page.getByRole("heading", { name: "Rizoto", exact: true })).toBeVisible();
    await expect(page.getByRole("dialog"), "Tap must not open photo choices").toBeHidden();
    await expectBowlPlaceholder(page.getByTestId("recipe-hero"));
    await expectRecipeHero(page, "svg");
    await expectRecipeReturn(page, secondCover);

    await placeholder.click({ delay: 750 });
    await expect(page.getByRole("heading", { name: "Rizoto", exact: true })).toBeVisible();
    await expect(page.getByRole("dialog")).toBeHidden();
  });

  test("preserves recipe title wrapping and alignment during open and close flights", async ({
    connectedPage: page,
    origin,
  }) => {
    await page.goto(`${origin}/app/`);
    await page.getByRole("tab", { name: "Kuchařka" }).click();

    await page.getByRole("button", { name: "Přidat recept", exact: true }).click();
    await page.getByLabel("Název jídla", { exact: true }).fill("Svíčková na smetaně");
    await page.getByRole("button", { name: "Uložit recept" }).click();
    expect(await expectTitleHandoff(page, "Svíčková na smetaně")).toBeGreaterThan(0);

    await page.getByRole("button", { name: "+ Nový recept" }).click();
    await page
      .getByLabel("Název jídla", { exact: true })
      .fill("Pečené kuřecí stehno s bramborovou kaší");
    await page.getByRole("button", { name: "Uložit recept" }).click();
    expect(
      await expectTitleHandoff(page, "Pečené kuřecí stehno s bramborovou kaší"),
    ).toBeGreaterThan(0);
  });
});
