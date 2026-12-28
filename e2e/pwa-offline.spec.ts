import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import {
  captureHaptics,
  expectNoHorizontalOverflow,
  expectQuietSync,
  finishButton,
  readHaptics,
  requireBox,
  waitForSyncPush,
} from "./helpers";

async function expectBasketBelowFold(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const list = document.querySelector('[aria-label="Položky"]');
    const basket = list?.querySelector('[data-testid="shopping-basket"]');
    return (
      list !== null &&
      basket !== null &&
      basket !== undefined &&
      basket.getBoundingClientRect().top >= list.getBoundingClientRect().bottom - 1
    );
  });
}

test.describe("installed PWA and offline shopping", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("ticking the final item hides a partially visible basket", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.seedShoppingItem({ item: "milk", name: "Mléko", amount: 1, unit: "l" });
    await household.seedShoppingItem({ item: "pears", name: "Hrušky", amount: 1, unit: "kg" });
    await household.push([{ kind: "join" }]);
    await page.goto(`${origin}/app/`);
    const list = page.getByLabel("Položky", { exact: true });
    await list.getByLabel("Koupeno Mléko", { exact: true }).click();
    await expect(list.getByLabel("Vrátit Mléko", { exact: true })).toBeVisible();
    await expectBasketBelowFold(page);
    await list.evaluate((node) => {
      node.scrollTop = 16;
    });
    const row = list.getByLabel("Koupeno Hrušky", { exact: true });
    const box = await requireBox(row, "last unchecked item");
    expect(await list.evaluate((node) => node.scrollTop)).toBe(16);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.getByText("Vše je v košíku!", { exact: true })).toBeVisible();
    await expectBasketBelowFold(page);
  });

  test("the update button leaves the upgrade screen once the server accepts this build", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.seedShoppingItem({ item: "milk", name: "Mléko", amount: 1, unit: "l" });
    const pulls = "**/api/sync/pull?*";
    await page.route(pulls, (route) =>
      route.fulfill({
        status: 426,
        json: {
          _tag: "UpgradeRequired",
          minSupportedVersionCode: 1,
          minSupportedJsApiVersion: 99,
        },
      }),
    );
    await page.goto(`${origin}/app/`);
    await expect(page.getByText("Je potřeba aktualizovat", { exact: true })).toBeVisible();
    await page.unroute(pulls);
    await page.getByRole("button", { name: "Aktualizovat", exact: true }).click();
    await expect(page.getByText("1 položka na seznamu", { exact: true })).toBeVisible();
  });

  test("catches up on reconnect, works offline with haptics and keeps API responses out of CacheStorage", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.seedShoppingItem({ item: "item-milk", name: "Молоко", amount: 1, unit: "l" });
    await household.seedShoppingItem({ item: "item-bread", name: "Chléb" });
    await household.push([{ kind: "join" }]);

    await page.goto(`${origin}/app/`);
    await expect(page.getByText("Молоко", { exact: true }).first()).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const emptyCart = page.getByRole("img", { name: "Prázdný košík" });
    await expect(emptyCart.locator("svg")).toBeVisible();
    const basketTitle = page.getByText("V košíku", { exact: true });
    await expect(basketTitle, "Empty basket must not show a title").toHaveCount(0);
    await expectBasketBelowFold(page);

    // Short lists start directly under progress, with a full-width add button.
    await page.waitForFunction(() => {
      const rows = document.querySelectorAll('[role="checkbox"][aria-label^="Koupeno "]');
      const row = rows[0]?.getBoundingClientRect();
      const list = document.querySelector('[aria-label="Položky"]')?.getBoundingClientRect();
      const add = document.querySelector('[aria-label="Přidat položku"]')?.getBoundingClientRect();
      if (row === undefined || list === undefined || add === undefined) return false;
      const gap = row.top - list.top;
      return gap >= 0 && gap <= 40 && add.width >= list.width - 48;
    });

    try {
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    } catch (error) {
      const diagnostic = await page.evaluate(async () => ({
        registrations: (await navigator.serviceWorker.getRegistrations()).map((r) => r.scope),
        caches: await caches.keys(),
      }));
      throw new Error(`${String(error)} (${JSON.stringify(diagnostic)})`, { cause: error });
    }

    // With the stream down and nothing queued, only the online listener prompts a fresh pull.
    const catchUp = page.waitForRequest(
      (request) => new URL(request.url()).pathname === "/api/sync/pull",
      { timeout: 3000 },
    );
    await page.evaluate(() => {
      globalThis.dispatchEvent(new Event("online"));
    });
    await catchUp;

    await page.unrouteAll({ behavior: "wait" });
    await page.context().setOffline(true);
    await page.reload();
    await expect(page.getByText("Молоко", { exact: true }).first()).toBeVisible();

    await captureHaptics(page);
    await page.getByLabel("Koupeno Молоко", { exact: true }).click();
    const undo = page.getByLabel("Vrátit Молоко", { exact: true });
    await expect(undo).toBeVisible();
    const halfBar = page.getByRole("progressbar", { name: "Koupeno 1 z 2" });
    await expect(halfBar).toBeVisible();
    await expect(halfBar.getByText("1/2", { exact: true }).first()).toBeVisible();
    await expect(basketTitle).toBeVisible();
    await expectBasketBelowFold(page);
    expect(await readHaptics(page), "Expected just one purchase tick").toEqual([6]);
    await expect(emptyCart).toHaveCount(0);

    await page.getByText("Chléb", { exact: true }).click();
    const buySheet = page.getByRole("dialog");
    await expect(buySheet.getByText("Kolik berete?", { exact: true })).toBeVisible();
    await buySheet.getByLabel("Obsah balení", { exact: true }).fill("1");
    await buySheet.getByLabel("Jednotka", { exact: true }).fill("ks");
    await buySheet.getByRole("button", { name: "Do košíku · 1 ks", exact: true }).click();
    await expect(page.getByText("Vše je v košíku!", { exact: true })).toBeVisible();
    const fullBar = page.getByRole("progressbar", { name: "Koupeno 2 z 2" });
    await expect(fullBar).toBeVisible();
    await expect(fullBar.getByText("2/2", { exact: true }).first()).toBeVisible();
    await expectBasketBelowFold(page);
    await expect(page.getByRole("button", { name: finishButton })).toBeVisible();

    await page.getByLabel("Vrátit Chléb", { exact: true }).click();
    await expect(page.getByLabel("Koupeno Chléb", { exact: true })).toBeVisible();
    await expectBasketBelowFold(page);
    await page.waitForFunction(() => {
      const list = document.querySelector('[aria-label="Položky"]')?.getBoundingClientRect();
      const row = document.querySelector('[aria-label="Koupeno Chléb"]')?.getBoundingClientRect();
      return (
        list !== undefined && row !== undefined && row.top >= list.top && row.bottom <= list.bottom
      );
    });

    await page.reload();
    await expect(undo).toBeVisible();
    await expectQuietSync(page);

    // Reconnect without reloading or tapping anything: the queued purchase uploads by itself.
    const uploaded = waitForSyncPush(page, "buy");
    await household.connect(page);
    await page.context().setOffline(false);
    await uploaded;
    await expectQuietSync(page);

    await page.reload();
    await expect(undo).toBeVisible();

    const privateCache = await page.evaluate(async () => {
      const lists = await Promise.all(
        (await caches.keys()).map(async (key) => (await caches.open(key)).keys()),
      );
      return lists.flat().some((request) => new URL(request.url).pathname.startsWith("/api/"));
    });
    expect(privateCache, "Private API response must not enter CacheStorage").toBe(false);
  });
});
