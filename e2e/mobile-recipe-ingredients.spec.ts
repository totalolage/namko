import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import {
  dragRow,
  gramOption,
  requireBox,
  revealSwipeActions,
  sleep,
  uploadPhotoByHolding,
  waitForSyncPush,
} from "./helpers";

async function expectLiftedIngredientPadding(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const node = document.querySelector('[data-testid="recipe-ingredients"]');
    return node === null || new DOMMatrix(getComputedStyle(node).transform).m42 === 0;
  });
  const potato = page.getByText("Brambory", { exact: true });
  await potato.scrollIntoViewIfNeeded();
  const box = await requireBox(potato, "Brambory row");
  const session = await page.context().newCDPSession(page);
  const x = box.x + 8;
  const y = box.y + box.height / 2;
  try {
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y }],
    });
    await sleep(330);
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x, y: y + 18 }],
    });
    const padding = await page.evaluate(() => {
      const body = document.querySelector('[aria-label="Brambory"]');
      const photo = document.querySelector('[aria-label="Upravit surovinu: Brambory"]');
      if (body === null || photo === null) return null;
      let card = body.parentElement;
      while (card !== null && getComputedStyle(card).boxShadow === "none") {
        card = card.parentElement;
      }
      if (card === null) return null;
      const cardRect = card.getBoundingClientRect();
      const photoRect = photo.getBoundingClientRect();
      const bodyRect = body.getBoundingClientRect();
      return {
        left: photoRect.left - cardRect.left,
        right: cardRect.right - bodyRect.right,
      };
    });
    expect(padding, "Missing lifted ingredient row").not.toBeNull();
    expect(padding?.left).toBeGreaterThanOrEqual(8);
    expect(padding?.right).toBeGreaterThanOrEqual(8);
  } finally {
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await session.detach();
  }
}

async function dragFlourBack(page: Page, row: Locator, potatoes: Locator): Promise<void> {
  const moved = await requireBox(row, "moved flour row");
  const next = await requireBox(potatoes, "potatoes row");
  await dragRow(page, moved, { y: next.y + next.height + 12 });
  await page.waitForFunction(() => {
    const flour = document.querySelector('[aria-label="Mouka"]');
    const potato = document.querySelector('[aria-label="Brambory"]');
    const egg = document.querySelector('[aria-label="Vejce"]');
    return (
      potato !== null &&
      flour !== null &&
      egg !== null &&
      (potato.compareDocumentPosition(flour) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
      (flour.compareDocumentPosition(egg) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    );
  });
}

test.describe("mobile recipe detail ingredient actions", () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true });

  test("reorders ingredients by drag, edits pantry packs from swipe, edits inline drafts and uploads item photo on hold", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.seedBramboraky();
    await page.goto(`${origin}/app/`);
    await page.getByRole("tab", { name: "Kuchařka" }).click();
    await page.getByText("Bramboráky", { exact: true }).click();

    const flourRows = page.getByText("Mouka", { exact: true });
    const row = flourRows.first();
    const potatoes = page.getByText("Brambory", { exact: true });

    await expectLiftedIngredientPadding(page);

    await row.scrollIntoViewIfNeeded();
    const box = await requireBox(row, "Mouka row");
    const target = await requireBox(potatoes, "Brambory row");
    await dragRow(page, box, target);
    await page.waitForFunction(() => {
      const flour = document.querySelector('[aria-label="Mouka"]');
      const potato = document.querySelector('[aria-label="Brambory"]');
      return (
        flour !== null &&
        potato !== null &&
        (flour.compareDocumentPosition(potato) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
      );
    });
    await dragFlourBack(page, row, potatoes);

    // Edit pantry item packs from swipe action.
    await revealSwipeActions(page, potatoes, "Brambory", "Brambory");
    await page.getByRole("button", { name: "Upravit Brambory" }).click();
    const sheet = page.getByRole("dialog");
    const pantryName = sheet.getByLabel("Název", { exact: true });
    await expect(pantryName).toHaveValue("Brambory");
    await expect(sheet.getByRole("button", { name: "Změnit fotku: Brambory" })).toBeVisible();
    await expect(sheet.getByText("2 ks", { exact: true })).toBeVisible();

    const savedPack = waitForSyncPush(page, "set", "commonPacks");
    await sheet.getByLabel("Velikost", { exact: true }).fill("500");
    await sheet.getByRole("combobox", { name: "Jednotka", exact: true }).fill("g");
    await sheet.getByRole("option", { name: gramOption }).first().click();
    await sheet.getByRole("button", { name: "+ Přidat balení" }).click();
    await expect(sheet.getByText("500 g", { exact: true })).toBeVisible();
    await savedPack;
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();

    await revealSwipeActions(page, potatoes, "Brambory", "Brambory");
    await page.getByRole("button", { name: "Upravit Brambory" }).click();
    await expect(sheet.getByText("500 g", { exact: true })).toBeVisible();
    const restoredPack = waitForSyncPush(page, "set", "commonPacks");
    await sheet.getByRole("button", { name: "Odebrat 500 g" }).click();
    await expect(sheet.getByText("500 g", { exact: true })).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await restoredPack;

    // Edit duplicate flour row, then remove it via swipe.
    await row.click();
    await expect(page.getByLabel("Surovina", { exact: true })).toHaveValue("Mouka");
    await page.getByLabel("Množství", { exact: true }).fill("17");
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(page.getByText("17", { exact: true })).toBeVisible();

    await revealSwipeActions(page, row, "Mouka", "Mouka");
    await page.getByRole("button", { name: "Odebrat Mouka" }).click();
    await expect(flourRows.nth(1)).toBeHidden();
    await expect(row).toBeVisible();
    await expect(page.getByText("17", { exact: true })).toBeHidden();

    // Swiping left starting on the ingredient photo also reveals the edit and delete actions.
    const eggPhoto = page.getByRole("button", { name: "Upravit surovinu: Vejce" });
    await revealSwipeActions(
      page,
      page.getByText("Vejce", { exact: true }),
      "Vejce",
      "Vejce",
      eggPhoto,
    );
    await expect(sheet, "Swiping from the photo must not open the ingredient sheet").toBeHidden();
    await page.getByLabel("Vejce", { exact: true }).first().tap();
    await page.waitForFunction((label) => {
      const button = document.querySelector(`[aria-label="${label}"]`);
      if (button === null) return false;
      const rect = button.getBoundingClientRect();
      return !button.contains(
        document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
      );
    }, "Odebrat Vejce");

    // Tap photo button to edit ingredient (no photo editor or remove icon inside edit sheet, autosaves).
    const amount = sheet.getByLabel("Množství", { exact: true });
    const nameField = sheet.getByRole("combobox", { name: "Surovina", exact: true });
    const save = sheet.getByRole("button", { name: "Uložit", exact: true });
    await eggPhoto.click();
    await expect(nameField).toHaveValue("Vejce");
    await expect(sheet.getByRole("button", { name: "Přidat fotku: Vejce" })).toHaveCount(0);
    await expect(sheet.getByRole("button", { name: "Odebrat surovinu Vejce" })).toHaveCount(0);
    await nameField.fill("");
    await expect(save, "An existing ingredient should autosave").toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(page.getByText("Vejce", { exact: true })).toBeVisible();

    for (const [before, after] of [
      ["4", "5"],
      ["5", "4"],
    ] as const) {
      await potatoes.click();
      await expect(amount).toHaveValue(before);
      await expect(nameField).toHaveValue("Brambory");
      await amount.fill(after);
      const taste = sheet.getByRole("checkbox", { name: "Podle chuti" });
      await taste.click();
      await expect(amount).toBeHidden();
      await taste.click();
      await expect(amount).toHaveValue(after);
      await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();
      await expect(page.getByText(`${after} ks`, { exact: true })).toBeVisible();
    }

    // Long-press ingredient avatar to upload an item photo directly.
    await uploadPhotoByHolding(page, page.getByRole("button", { name: "Upravit surovinu: Vejce" }));
    await expect(page.getByLabel("Fotka: Vejce", { exact: true })).toBeVisible();
  });
});
