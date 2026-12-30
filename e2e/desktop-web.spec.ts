import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import {
  expectBorderLabel,
  expectDialogEntrance,
  expectNoHorizontalOverflow,
  expectQuietSync,
  householdUnits,
  pieceOption,
  requireBox,
  waitForSyncPush,
} from "./helpers";

const unitLabel = /^Jednotka$/;
const literOption = /^litr\b/u;
const tablespoonOption = /^lžíce\b/u;
const twoLitrePacks = /2 × 1 l/u;
const photoButtonLabel = /fotku/i;

async function expectUnclippedIngredientChoices(page: Page): Promise<void> {
  const visible = await page.getByRole("option").evaluateAll(
    (nodes) =>
      nodes.length >= 6 &&
      nodes.every((node, index) => {
        // Five fit at once. A staged item can add a sixth result in the scrollable list.
        if (index >= 5) node.scrollIntoView({ block: "nearest" });
        const box = node.getBoundingClientRect();
        return [box.top + 2, box.bottom - 2].every((y) =>
          node.contains(document.elementFromPoint(box.x + box.width / 2, y)),
        );
      }),
  );
  expect(visible, "Recipe dialog clipped the ingredient choices").toBe(true);
}

async function expectNoManualPhotoControls(page: Page): Promise<void> {
  for (const label of [
    "Přidat fotku jídla",
    "Změnit fotku jídla",
    "Vygenerovat obrázek",
    "Vyfotit",
    "Nahrát obrázek",
    "Přegenerovat ilustraci",
  ]) {
    await expect(
      page.getByRole("button", { name: label, exact: true }),
      `Retired manual photo control must not appear: ${label}`,
    ).toHaveCount(0);
  }
}

const androidAppLink = /^Aplikace pro Android/;

test.describe("desktop web app", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("animates the recipe dialog, keeps ingredient combobox unclipped and exposes no manual photo controls", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    const { potatoPhotoId } = await household.seedBramboraky();
    // Add a sixth household item so the 5-item visible listbox exercises scrolling at 1280x800 too.
    await household.push([
      {
        kind: "recipe",
        recipe: "recipe-kmin-seed",
        base: "",
        name: "Kmínka",
        ingredients: [{ item: "item-kmin", name: "Kmín", amount: null, unit: "" }],
      },
    ]);

    await page.goto(`${origin}/?desktop=1`);
    await page.getByRole("button", { name: "Kuchařka", exact: true }).click();
    await expectDialogEntrance(page, "Nový recept", "scale", () =>
      page.getByRole("button", { name: "+ Nový recept" }).click(),
    );

    await page.getByLabel("Název jídla", { exact: true }).fill("Polévka");
    await expectNoManualPhotoControls(page);

    const field = page.getByRole("combobox", { name: "Surovina" });
    await field.click();
    const potato = page.getByRole("option", { name: "Brambory", exact: true });
    await expect(potato).toBeVisible();
    await expectUnclippedIngredientChoices(page);

    await field.pressSequentially("bram");
    await field.press("ArrowDown");
    await expect(potato).toHaveAttribute("aria-selected", "true");
    await expect(potato).toHaveAttribute("tabindex", "-1");
    const potatoOptionId = await potato.getAttribute("id");
    expect(potatoOptionId).not.toBeNull();
    await expect(field).toHaveAttribute("aria-activedescendant", potatoOptionId ?? "");

    await field.press("Enter");
    await expect(potato).toBeHidden();
    await expect(field).toHaveValue("Brambory");
    await page.waitForFunction(
      (id) =>
        [...document.querySelectorAll<HTMLImageElement>("dialog[open] img")].some(
          (img) => img.src.endsWith(`/api/photos/${id}`) && img.naturalWidth > 0,
        ),
      potatoPhotoId,
    );

    const unitField = page.getByRole("combobox", { name: "Jednotka" });
    await unitField.click();
    const unitList = page.getByRole("listbox", { name: "Jednotky domácnosti" });
    const existingSection = unitList.getByRole("group", { name: "Pro tuto surovinu" });
    const otherSection = unitList.getByRole("group", { name: "Ostatní jednotky" });
    await expect(existingSection).toBeVisible();
    await expect(otherSection).toBeVisible();
    await expect(unitList.getByRole("option").first()).toHaveAccessibleName(pieceOption);
    await expect(existingSection.getByRole("option", { name: pieceOption })).toBeVisible();
    await unitField.press("Escape");
    await expect(unitList).toBeHidden();

    await field.fill("Sůl");
    await expect(page.getByRole("option", { name: "Nová surovina" })).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "Nová surovina" })).toHaveCount(0);
    await expect(field, "Typing an ingredient must keep focus").toBeFocused();
    await expect(field).toHaveValue("Sůl");
    await expect(page.getByRole("listbox")).toBeHidden();

    await page.getByRole("button", { name: "+ Další surovina" }).click();
    await unitField.first().click();
    await expect(unitList).toBeVisible();
    const listZ = await unitList.evaluate((node) => Number(getComputedStyle(node).zIndex));
    const laterLabelZ = await page
      .locator("dialog[open] label")
      .filter({ hasText: unitLabel })
      .nth(1)
      .evaluate((node) => getComputedStyle(node).zIndex);
    expect(listZ, "Open unit dropdown must establish a positive z-index layer").toBeGreaterThan(0);
    expect(laterLabelZ, "Sibling field labels must not stack above an open dropdown").toBe("auto");
    await unitField.first().press("Escape");
    await expect(unitList).toBeHidden();
    await field.nth(1).click();
    await expect(potato).toBeVisible();
    await page.getByRole("button", { name: "Odebrat surovinu Sůl" }).click();
    await expect(page.getByRole("listbox")).toBeHidden();
    await expect(field).toHaveCount(1);

    await page.setViewportSize({ width: 1280, height: 600 });
    for (let i = 0; i < 9; i += 1) {
      await page.getByRole("button", { name: "+ Další surovina" }).click();
    }
    await field.first().evaluate((node) => {
      node.scrollIntoView({ block: "start" });
    });
    await field.first().click();
    await expect(potato).toBeVisible();
    await expectUnclippedIngredientChoices(page);
  });

  test("handles basket undo, offline auto-sync, unit linking and Android install link", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.seedBramboraky({ recipePhoto: false, potatoPhoto: false });

    await page.goto(`${origin}/?desktop=1`);
    await page.getByRole("button", { name: "Nákup", exact: true }).click();
    const addForm = page.getByRole("form", { name: "Přidat položku" });
    const input = addForm.getByPlaceholder("Co je potřeba?");
    const shoppingAmount = addForm.getByLabel("Množství", { exact: true });
    const shoppingUnit = addForm.getByRole("combobox", { name: "Jednotka", exact: true });
    await expectBorderLabel(addForm, "Položka", addForm.getByRole("combobox", { name: "Položka" }));
    await expectBorderLabel(addForm, "Množství", shoppingAmount);
    await expectBorderLabel(addForm, "Jednotka", shoppingUnit);
    await input.fill("Молоко");
    await shoppingAmount.fill("2");
    for (const width of [320, 390] as const) {
      await page.setViewportSize({ width, height: 800 });
      await shoppingUnit.click();
      const option = addForm.getByRole("option", { name: literOption });
      await expect(option).toBeVisible();
      const [listBox, amountBox, unitBox, submitBox] = await Promise.all([
        requireBox(addForm.getByRole("listbox"), `shopping unit listbox at ${width}px`),
        requireBox(shoppingAmount, `shopping amount at ${width}px`),
        requireBox(shoppingUnit, `shopping unit at ${width}px`),
        requireBox(
          addForm.getByRole("button", { name: "Přidat položku", exact: true }),
          `shopping submit at ${width}px`,
        ),
      ]);
      expect(listBox.x, `Unit listbox clipped left at ${width}px`).toBeGreaterThanOrEqual(0);
      expect(
        listBox.x + listBox.width,
        `Unit listbox clipped right at ${width}px`,
      ).toBeLessThanOrEqual(width);
      expect(Math.abs(amountBox.y - unitBox.y)).toBeLessThanOrEqual(2);
      expect(
        Math.abs(unitBox.y - submitBox.y),
        `Submit wrapped onto a third line at ${width}px`,
      ).toBeLessThanOrEqual(2);
      await shoppingUnit.press("Escape");
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await shoppingUnit.click();
    await addForm.getByRole("option", { name: literOption }).click();
    await expect(shoppingUnit).toHaveValue("l");
    await shoppingAmount.fill("");
    await shoppingUnit.fill("");
    await addForm.getByRole("button", { name: "Přidat položku", exact: true }).click();
    const buy = page.getByLabel("Koupit Молоко", { exact: true });
    await expect(buy).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.reload();
    await page.getByRole("button", { name: "Otevřít nákup", exact: true }).click();
    await buy.click();
    const picker = page.getByRole("dialog", { name: "Koupeno: Молоко", exact: true });
    await expect(picker).toBeVisible();
    await picker.getByLabel("Obsah", { exact: true }).fill("1");
    await picker.getByRole("combobox", { name: "Jednotka", exact: true }).fill("l");
    await picker.getByRole("option", { name: literOption }).click();
    await picker.getByRole("button", { name: "Zapsat nákup", exact: true }).click();
    await expect(picker).toBeHidden();
    await page.waitForFunction(() => {
      const basket = document.querySelector('section[aria-label="V košíku"]');
      const list = document.querySelector('[aria-label="Nákupní seznam"]')?.firstElementChild;
      return (
        list !== null &&
        list !== undefined &&
        basket !== null &&
        basket.getBoundingClientRect().top >= list.getBoundingClientRect().bottom - 1
      );
    });

    const undonePromise = waitForSyncPush(page, "undo");
    await page.getByText("Vrátit", { exact: true }).first().click();
    await expect(buy).toBeVisible();
    await undonePromise;

    // Record offline, then reconnect without reloading: the client uploads by itself.
    await page.unrouteAll({ behavior: "wait" });
    await page.context().setOffline(true);
    await input.fill("Chléb");
    await page.getByRole("button", { name: "Přidat položku", exact: true }).click();
    await expect(page.getByLabel("Koupit Chléb", { exact: true })).toBeVisible();
    await expectQuietSync(page);

    const addedPromise = waitForSyncPush(page, "add", "Chléb");
    await household.connect(page);
    await page.context().setOffline(false);
    await addedPromise;
    await expectQuietSync(page);

    await page.getByRole("button", { name: "Domácnost", exact: true }).click();
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await page.getByRole("button", { name: householdUnits }).click();
    await button("+ Přidat jednotku").click();
    await page.getByLabel("Název jednotky").fill("pytel");
    const unitSaved = waitForSyncPush(page, "unit", "pytel");
    await button("Přidat").click();
    await unitSaved;

    await button("Propojit jednotky").click();
    const units = page.getByRole("combobox", { name: "Jednotka" });
    await units.first().selectOption({ label: "pytel" });
    await units.last().selectOption({ label: "gram" });
    await page.getByRole("textbox", { name: "Množství" }).last().fill("500");
    const ingredient = page.getByRole("combobox", { name: "Platí jen pro surovinu" });
    await expectBorderLabel(page, "Platí jen pro surovinu", ingredient);
    await expectBorderLabel(page, "Jednotka", units.first());
    const hasArrowInset = await ingredient.evaluate((field) => {
      const css = getComputedStyle(field);
      return css.paddingInlineEnd === "40px" && css.backgroundPositionX.includes("14px");
    });
    expect(hasArrowInset, "Missing shared select arrow inset").toBe(true);
    await ingredient.selectOption({ label: "Brambory" });
    const linked = waitForSyncPush(page, "link", "forItem");
    await button("Propojit jednotky").click();
    await linked;
    await button("Zpět").click();

    await page.getByRole("button", { name: "Účet a zařízení", exact: true }).click();
    await page.getByRole("link", { name: androidAppLink }).click();
    await expect(page).toHaveURL(`${origin}/?install=android`);
  });

  test("starts items at one piece, keeps every unit reachable and records pack contents", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.seedShoppingItem({ item: "milk", name: "Mléko", amount: 2, unit: "balení" });
    await household.seedShoppingItem({ item: "card", name: "Přání", amount: 1, unit: "ks" });
    await household.seedShoppingItem({ item: "books", name: "Omalovánky", amount: 3, unit: "ks" });

    await page.goto(`${origin}/?desktop=1`);
    await page.getByRole("button", { name: "Nákup", exact: true }).click();
    const outstanding = page.getByRole("list", { name: "Zbývá koupit" });
    const card = outstanding.getByRole("listitem").filter({ hasText: "Přání" });
    const books = outstanding.getByRole("listitem").filter({ hasText: "Omalovánky" });
    await expect(card).not.toContainText("ks");
    await expect(card).not.toContainText("1");
    await expect(books).toContainText("3");
    await expect(books).not.toContainText("ks");

    const addForm = page.getByRole("form", { name: "Přidat položku" });
    const shoppingUnit = addForm.getByRole("combobox", { name: "Jednotka", exact: true });
    await expect(addForm.getByLabel("Množství", { exact: true })).toHaveValue("1");
    await expect(shoppingUnit).toHaveValue("ks");
    await shoppingUnit.click();
    await expect(addForm.getByRole("option", { name: literOption })).toBeVisible();
    await expect(addForm.getByRole("option", { name: tablespoonOption })).toHaveCount(0);
    await addForm.getByRole("option", { name: "Další jednotky…" }).click();
    await expect(addForm.getByRole("option", { name: tablespoonOption })).toBeVisible();
    await shoppingUnit.press("Escape");

    const piecesBought = waitForSyncPush(page, "buy", '"unit":"ks"');
    await page.getByLabel("Koupit Omalovánky", { exact: true }).click();
    await piecesBought;

    await page.getByLabel("Koupit Mléko", { exact: true }).click();
    const picker = page.getByRole("dialog", { name: "Koupeno: Mléko", exact: true });
    await expect(picker.getByLabel("Počet balení", { exact: true })).toHaveValue("2");
    await picker.getByLabel("Obsah balení", { exact: true }).fill("1");
    await picker.getByRole("combobox", { name: "Jednotka", exact: true }).fill("l");
    await picker.getByRole("option", { name: literOption }).click();
    const packBought = waitForSyncPush(page, "buy", '"pack":');
    await picker.getByRole("button", { name: "Zapsat nákup", exact: true }).click();
    await packBought;
    await expect(picker).toBeHidden();
    const basket = page.getByRole("region", { name: "V košíku" });
    const milkBought = basket.getByRole("listitem").filter({ hasText: "Mléko" });
    await expect(milkBought).toHaveText(twoLitrePacks);

    const undone = waitForSyncPush(page, "undo");
    await milkBought.getByRole("button", { name: "Vrátit", exact: true }).click();
    await undone;
    await page.getByLabel("Koupit Mléko", { exact: true }).click();
    await expect(picker.getByRole("button", { name: "1 l", exact: true })).toHaveCount(0);
  });

  test("displays existing ingredient and recipe photos read-only across shopping and recipe editors", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    const { potatoPhotoId } = await household.seedBramboraky();

    await page.goto(`${origin}/?desktop=1`);
    await page.getByRole("button", { name: "Nákup", exact: true }).click();
    const addForm = page.getByRole("form", { name: "Přidat položku" });
    await expect(
      addForm.getByRole("button", { name: photoButtonLabel }),
      "Shopping draft must not offer a manual photo button",
    ).toHaveCount(0);

    const input = page.getByPlaceholder("Co je potřeba?");
    await input.fill("bram");
    await page.getByRole("option", { name: "Brambory", exact: true }).click();
    await expect(addForm.locator("img")).toHaveAttribute("src", `/api/photos/${potatoPhotoId}`);

    const addedPromise = waitForSyncPush(page, "add", "Brambory");
    await page.getByRole("button", { name: "Přidat položku", exact: true }).click();
    await addedPromise;
    await expect(page.getByLabel("Koupit Brambory", { exact: true })).toBeVisible();
    await page.waitForFunction(
      (id) =>
        [...document.images].some(
          (img) => img.src.endsWith(`/api/photos/${id}`) && img.naturalWidth > 0,
        ),
      potatoPhotoId,
    );

    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("Upravit Brambory").click();
    const rowDialog = page.getByRole("dialog", { name: "Brambory" });
    await expect(rowDialog.locator("img")).toHaveAttribute("src", `/api/photos/${potatoPhotoId}`);
    await expect(
      rowDialog.getByRole("button", { name: photoButtonLabel }),
      "Row editor must not offer a manual photo button",
    ).toHaveCount(0);
    await rowDialog.getByRole("button", { name: "Zavřít", exact: true }).click();

    await button("Kuchařka").click();
    await button("Bramboráky").click();
    const detail = page.getByRole("dialog", { name: "Bramboráky" });
    await expect(detail.locator('img[src="/api/photos/photo-bramboraky"]')).toBeVisible();
    await expectNoManualPhotoControls(page);

    await detail.getByRole("button", { name: "Upravit", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "Upravit recept" });
    await expect(editor.locator('img[src="/api/photos/photo-bramboraky"]')).toBeVisible();
    await expect(editor.locator(`img[src="/api/photos/${potatoPhotoId}"]`)).toBeVisible();
    await expectNoManualPhotoControls(page);
  });
});
