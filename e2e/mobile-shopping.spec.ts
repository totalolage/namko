import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import {
  captureHaptics,
  dragRow,
  expectBorderLabel,
  expectNoHorizontalOverflow,
  readHaptics,
  requireBox,
  revealSwipeActions,
  sleep,
  tinyJpegBytes,
  waitForSyncPush,
} from "./helpers";

async function exerciseHoldAndDrag(page: Page, row: Locator): Promise<void> {
  const dialog = page.getByRole("dialog");
  await row.hover();
  await page.mouse.down();
  await sleep(330);
  await page.mouse.up();
  await sleep(200);
  await expect(dialog, "Interrupted hold must not open a dialog").toBeHidden();
  await expect(
    page.getByLabel("Koupeno Hrušky", { exact: true }),
    "Interrupted hold must not buy item",
  ).toBeVisible();

  await captureHaptics(page);
  await row.hover();
  await page.mouse.down();
  await sleep(560);
  await expect(dialog, "Picker must not appear before release").toBeHidden();
  await page.mouse.up();
  await expect(dialog).toBeVisible();

  const pulses = await readHaptics(page);
  expect(
    Array.isArray(pulses[0]),
    `Expected hold haptic pattern, got ${JSON.stringify(pulses)}`,
  ).toBe(true);
  expect(pulses.filter((p) => p === 6)).toHaveLength(1);
  expect(pulses.at(-1)).toBe(6);

  const other = dialog.getByText("Jiné množství", { exact: true });
  await other.click();
  await expect(dialog.getByText("Kolik berete?", { exact: true })).toBeVisible();
  const count = dialog.getByLabel("Počet balení", { exact: true });
  const minus = dialog.getByLabel("Ubrat balení", { exact: true });
  const plus = dialog.getByLabel("Přidat balení", { exact: true });
  const minusBox = await requireBox(minus, "stepper minus");
  const countBox = await requireBox(count, "stepper count");
  const plusBox = await requireBox(plus, "stepper plus");
  expect(minusBox.x + minusBox.width).toBeLessThanOrEqual(countBox.x + 1);
  expect(countBox.x + countBox.width).toBeLessThanOrEqual(plusBox.x + 1);
  await expectBorderLabel(
    dialog,
    "Obsah balení",
    dialog.getByLabel("Obsah balení", { exact: true }),
  );
  const customUnit = dialog.getByRole("combobox", { name: "Jednotka", exact: true });
  await expectBorderLabel(dialog, "Jednotka", customUnit);
  await expectBorderLabel(
    dialog,
    "Název balení",
    dialog.getByLabel("Název balení", { exact: true }),
  );
  await customUnit.click();
  await expect(dialog.getByRole("option").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await plus.click();
  await page.keyboard.press("Escape");
  await expect(other).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  const box = await requireBox(row, "Hrušky row");
  const potato = page.getByText("Brambory", { exact: true });
  const target = await requireBox(potato, "Brambory row");
  expect(target.y, "Expected pears below potatoes").toBeLessThan(box.y);

  const movedPromise = waitForSyncPush(page, "move");
  await dragRow(page, box, target);
  await movedPromise;
  await page.waitForFunction(() => {
    const pears = document.querySelector('[aria-label="Koupeno Hrušky"]');
    const potatoes = document.querySelector('[aria-label="Koupeno Brambory"]');
    return (
      pears !== null &&
      potatoes !== null &&
      (pears.compareDocumentPosition(potatoes) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    );
  });
  await expect(dialog, "Drag must not also open a dialog").toBeHidden();
}

test.describe("mobile shopping interactions", () => {
  test.use({ viewport: { width: 320, height: 740 } });

  test("adds item photo draft, handles hold/haptics/drag reorder, swipe edit, undo and toast expiry", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.seedShoppingItem({
      item: "item-brambory",
      name: "Brambory",
      photoId: "photo-brambory",
    });
    await household.push([{ kind: "join" }]);

    await page.goto(`${origin}/app/`);
    await expect(page.getByLabel("Fotka: Brambory", { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.getByRole("button", { name: "Přidat položku", exact: true }).click();
    const field = page.getByPlaceholder("Např. jogurt");
    await expect(field).toBeVisible();
    // Saving after a reload also has no previous screen to pop.
    await page.reload();
    await expect(field).toBeVisible();

    const unit = page.getByRole("combobox", { name: "Jednotka", exact: true });
    await expect(unit, "Unit keyboard must start in lowercase").toHaveAttribute(
      "autocapitalize",
      "none",
    );
    await unit.click();
    await expect(page.getByRole("option", { name: "kilogram" })).toBeVisible();
    await unit.fill("balení");
    await page.getByRole("option", { name: "+ Přidat „balení“", exact: true }).click();
    await expect(unit).toHaveValue("balení");
    await unit.fill("");
    await page.keyboard.press("Escape");
    const placeholderColor = await field.evaluate(
      (element) => getComputedStyle(element, "::placeholder").color,
    );
    expect(placeholderColor).toBe("rgb(89, 99, 88)");

    await field.fill("Hrušky");
    await page.getByRole("button", { name: "Přidat fotku: Hrušky" }).click();
    await page.route(
      `${origin}/api/photos/generate`,
      (route) => route.fulfill({ contentType: "image/jpeg", body: Buffer.from(tinyJpegBytes) }),
      { times: 1 },
    );
    await page.getByRole("button", { name: "Vygenerovat obrázek" }).click();
    await page.getByRole("button", { name: "Vygenerovat", exact: true }).click();
    await expect(page.getByRole("button", { name: "Změnit fotku: Hrušky" })).toBeVisible();

    await field.fill("hrusky");
    await expect(page.getByRole("button", { name: "Změnit fotku: hrusky" })).toBeVisible();
    await field.fill("Jablka");
    await expect(page.getByRole("button", { name: "Přidat fotku: Jablka" })).toBeVisible();
    await field.fill("Hrušky");

    const savedPromise = waitForSyncPush(page, "add", "itemPhoto");
    await page.getByRole("button", { name: "Přidat na seznam" }).click();
    await savedPromise;

    const row = page.getByText("Hrušky", { exact: true });
    await expect(row).toBeVisible();
    await exerciseHoldAndDrag(page, row);

    await revealSwipeActions(page, row, "Hrušky");
    await page.locator('[aria-label^="Upravit"][aria-label*="Hrušky"]').click();
    const dialog = page.getByRole("dialog");
    const nameInput = dialog.getByLabel("Název", { exact: true });
    await expect(nameInput).toBeVisible();
    await expect(dialog.getByRole("combobox", { name: "Jednotka", exact: true })).toBeVisible();
    await expect(dialog.getByText("Uložit", { exact: true })).toBeHidden();

    const scrollLeft = await page
      .getByLabel("Položky", { exact: true })
      .evaluate((list) => list.scrollLeft);
    expect(scrollLeft, "Swiping must not horizontally shift the list").toBe(0);

    await nameInput.fill("Hrušky zelené");
    await dialog.getByRole("button", { name: "Změnit fotku: Hrušky zelené" }).click();
    await expect(dialog.getByRole("button", { name: "Vygenerovat obrázek" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(nameInput, "Closing photo choices must keep the draft").toHaveValue(
      "Hrušky zelené",
    );

    await page.mouse.click(10, 12);
    await expect(dialog).toBeHidden();

    const renamed = page.getByText("Hrušky zelené", { exact: true });
    await expect(renamed).toBeVisible();
    await revealSwipeActions(page, renamed, "Hrušky zelené");
    const trash = page.locator('[aria-label^="Odebrat"][aria-label*="Hrušky"]');
    await trash.click();
    const toast = page.getByRole("button", { name: "Odebráno: Hrušky zelené. Vrátit" });
    await expect(renamed).toBeHidden();
    await toast.click();
    await expect(page.getByLabel("Fotka: Hrušky zelené", { exact: true })).toBeVisible();

    const phone = page.viewportSize() ?? { width: 320, height: 740 };
    await page.setViewportSize({ width: 965, height: 810 });
    await renamed.click({ delay: 600 });
    await expect(dialog.getByText("Jiné množství", { exact: true })).toBeVisible();
    const close = dialog
      .getByRole("button", { name: "Zavřít", exact: true })
      .filter({ has: page.locator("svg") });
    const closeBox = await requireBox(close, "unfolded picker close button");
    expect(closeBox.x).toBeGreaterThanOrEqual(500);
    expect(closeBox.width).toBeGreaterThanOrEqual(44);
    expect(closeBox.height).toBeGreaterThanOrEqual(44);
    await close.click();
    await expect(dialog).toBeHidden();
    await page.setViewportSize(phone);

    await revealSwipeActions(page, renamed, "Hrušky zelené");
    await trash.click();
    await expect(toast).toBeVisible();
    const start = Date.now();
    await expect(toast).toBeHidden({ timeout: 8000 });
    expect(Date.now() - start, "Undo toast expired too early").toBeGreaterThanOrEqual(4000);
    await expect(renamed).toBeHidden();
  });

  test("preserves scroll position when swiping a wrapped item in a scrolled list", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    const wrappedName = "Rajčata cherry loupaná v plechovce 400 g";
    const items = ["Brambory", wrappedName, ...Array.from({ length: 9 }, (_, i) => `Jablko ${i}`)];
    await household.push([
      ...items.map((name, index) => ({
        kind: "add" as const,
        item: `item-${index}`,
        name,
        unit: "",
        amount: null,
      })),
      { kind: "join" },
    ]);

    await page.goto(`${origin}/app/`);
    const list = page.getByLabel("Položky", { exact: true });
    const row = page.getByText(wrappedName, { exact: true });
    await expect(row).toBeVisible();
    await row.scrollIntoViewIfNeeded();
    const top = await list.evaluate((node) => node.scrollTop);
    await revealSwipeActions(page, row, wrappedName);
    expect(
      await list.evaluate((node) => node.scrollTop),
      "Revealing actions on a wrapped name moved the list",
    ).toBe(top);

    const next = "Jablko 8";
    await revealSwipeActions(page, page.getByText(next, { exact: true }), next);
  });
});
