import { expect, test } from "./fixtures";
import { expectNoHorizontalOverflow, requireBox } from "./helpers";

test.describe("Ukrainian first visit", () => {
  test.use({
    viewport: { width: 320, height: 740 },
    extraHTTPHeaders: { "Accept-Language": "uk-UA, cs;q=0.2" },
  });

  test("renders Ukrainian empty screens without horizontal overflow", async ({
    connectedPage: page,
    origin,
  }) => {
    await page.goto(`${origin}/app/`);
    await expect(page.getByText("З чого почати?", { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.getByRole("tab", { name: "Покупки", exact: true }).click();
    await expect(page.getByText("Перша покупка", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Додати товар", exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    for (const [tab, title] of [
      ["Рецепти", "Ваші рецепти"],
      ["Комора", "Пропозицій поки немає"],
    ] as const) {
      await page.getByRole("tab", { name: tab }).click();
      await expect(page.getByText(title, { exact: true })).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }
  });

  test("the purchase toast shows its whole undo instruction on a narrow phone", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.seedShoppingItem({ item: "item-milk", name: "Молоко", amount: 1, unit: "l" });
    await page.goto(`${origin}/app/list`);
    await page.getByRole("checkbox", { name: "Молоко" }).click();
    const toast = page.getByRole("button", { name: "У кошику: Молоко" });
    const action = toast.getByText("Торкніться, щоб повернути", { exact: true });
    await expect(action).toBeVisible();
    const clipped = await action.evaluate(
      (node) => node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight,
    );
    expect(clipped).toBe(false);
    const bounds = await requireBox(toast, "toast");
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(320 - 64);
    await page.screenshot({ path: test.info().outputPath("toast-uk.png") });
  });
});

test.describe("language negotiation and persistence", () => {
  test.use({
    viewport: { width: 320, height: 740 },
    extraHTTPHeaders: { "Accept-Language": "en, cs;q=0.4, uk-UA;q=0.8" },
  });

  test("negotiates locale headers, persists choice offline and overrides Accept-Language on desktop", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.seedShoppingItem({ item: "item-milk", name: "Молоко" });

    const response = await page.goto(origin);
    expect(response).not.toBeNull();
    const headers = response?.headers() ?? {};
    expect(headers["content-language"]).toBe("uk");
    expect(headers["vary"]).toBe("Accept-Language, Cookie");

    await expect(
      page.getByRole("heading", { name: "Один список для всієї родини." }),
    ).toBeVisible();
    await expect(page.getByText("Ми з Україною", { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.getByRole("button", { name: "Čeština" }).click();
    await page.getByRole("link", { name: "Otevřít aplikaci" }).click();
    await expect(page.getByRole("tab", { name: "Nákup" })).toBeVisible();

    await page.goto(`${origin}/app/`);
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    await page.getByRole("button", { name: "Účet a zařízení", exact: true }).click();
    await page.getByRole("radio", { name: "Українська" }).click();
    await page
      .getByRole("button", { name: "Закрити", exact: true })
      .filter({ has: page.locator("svg") })
      .click();
    await page.getByRole("tab", { name: "Покупки" }).click();
    await expect(page.getByText("Молоко", { exact: true }).first()).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.unrouteAll({ behavior: "wait" });
    await page.context().setOffline(true);
    await page.reload();
    await expect(page.getByRole("tab", { name: "Покупки", selected: true })).toBeVisible();
    await expect(page.getByText("Молоко", { exact: true }).first()).toBeVisible();
    await expect(
      page.locator('html[lang="uk"] link[rel="manifest"][href="/app/uk.webmanifest"]'),
    ).toBeAttached();

    await page.context().setOffline(false);
    await household.connect(page);
    await page.setExtraHTTPHeaders({ "Accept-Language": "cs" });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${origin}/?desktop=1`);
    await expect(page.getByRole("button", { name: "Головна", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Покупки", exact: true }).click();
    await expect(page.getByPlaceholder("Що потрібно?")).toBeVisible();
    await expect(page.getByLabel("Купити Молоко", { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.setViewportSize({ width: 320, height: 740 });
    await expectNoHorizontalOverflow(page);
  });
});
