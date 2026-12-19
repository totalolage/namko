import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import {
  expectBorderLabel,
  expectDialogEntrance,
  expectIngredientGenerateRequest,
  expectNoHorizontalOverflow,
  expectQuietSync,
  gramOption,
  householdUnits,
  pieceOption,
  requireBox,
  tinyJpegBytes,
  waitForSyncPush,
} from "./helpers";

const unitLabel = /^Jednotka$/;
const literOption = /^litr\b/u;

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

async function exerciseDesktopCameraAndUpload(page: Page): Promise<void> {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  // Headless Chromium has no capture device. Supply a real video track from a test canvas.
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = (constraints) => {
      const video = constraints?.video;
      const audio = constraints?.audio;
      if (video === false || video === undefined || (audio !== false && audio !== undefined)) {
        throw new Error("Expected camera only");
      }
      const canvas = document.createElement("canvas");
      const stream = canvas.captureStream(10);
      const context = canvas.getContext("2d");
      const draw = () => {
        if (!stream.active) return;
        context?.fillRect(0, 0, canvas.width, canvas.height);
        requestAnimationFrame(draw);
      };
      draw();
      return Promise.resolve(stream);
    };
  });

  await button("Přidat fotku jídla").click();
  await expect(button("Vygenerovat obrázek")).toBeVisible();
  await button("Vyfotit").click();
  await page.waitForFunction(() => {
    const video = document.querySelector("video");
    return video !== null && video.videoWidth > 0;
  });
  const track = await page.locator("video").evaluateHandle((video) => {
    if (!(video instanceof HTMLVideoElement) || !(video.srcObject instanceof MediaStream)) {
      throw new Error("Expected MediaStream on video element");
    }
    return video.srcObject.getVideoTracks()[0];
  });
  await button("Vyfotit").click();
  const tile = button("Změnit fotku jídla");
  await expect(tile).toBeVisible();
  expect(await track.evaluate((t) => t?.readyState), "Camera track must end after capture").toBe(
    "ended",
  );

  const captured = await tile.locator("img").getAttribute("src");
  await tile.click();
  const chooserPromise = page.waitForEvent("filechooser");
  await button("Nahrát obrázek").click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: "test.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from(tinyJpegBytes),
  });
  await page.waitForFunction((previous) => {
    const image = document.querySelector<HTMLImageElement>('[aria-label="Změnit fotku jídla"] img');
    return image !== null && image.src !== previous && image.naturalWidth > 0;
  }, captured);
}

async function exerciseResponsiveNewIngredientDialog(page: Page, field: Locator): Promise<void> {
  await page.setViewportSize({ width: 390, height: 800 });
  await field.fill("Mořská");
  await expectDialogEntrance(page, "Nová surovina", "translate", () =>
    page.getByRole("option", { name: "+ Nová surovina „Mořská“" }).click(),
  );
  const dialog = page.getByRole("dialog", { name: "Nová surovina", exact: true });
  const name = dialog.getByLabel("Název", { exact: true });
  await expect(name).toHaveValue("Mořská");

  await page.setViewportSize({ width: 390, height: 800 });
  const phoneBox = await requireBox(dialog, "new ingredient dialog at 390px");
  expect(phoneBox.x).toBe(0);
  expect(phoneBox.width).toBe(390);
  expect(Math.abs(phoneBox.y + phoneBox.height - 800)).toBeLessThanOrEqual(1);

  for (const width of [820, 1280] as const) {
    await page.setViewportSize({ width, height: 800 });
    const box = await requireBox(dialog, `new ingredient dialog at ${width}px`);
    expect(box.x).toBeGreaterThan(0);
    expect(box.y).toBeGreaterThan(0);
    expect(Math.abs(2 * box.x + box.width - width)).toBeLessThanOrEqual(1);
  }

  await name.fill("Sůl");
  const packSize = dialog.getByLabel("Velikost balení", { exact: true });
  await packSize.fill("500");
  const unit = dialog.getByRole("combobox", { name: "Jednotka balení" });
  await expectBorderLabel(dialog, "Název", name);
  await expectBorderLabel(dialog, "Velikost balení", packSize);
  await expectBorderLabel(dialog, "Jednotka balení", unit);
  await unit.fill("g");
  await dialog.getByRole("option", { name: gramOption }).click();
  await dialog.getByRole("button", { name: "+ Přidat balení" }).click();
  await dialog.getByRole("button", { name: "Přidat surovinu" }).click();
  await expect(dialog).toBeHidden();
}

test.describe("desktop web app", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("animates recipe & ingredient dialogs, captures camera photo and keeps ingredient combobox unclipped", async ({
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
    await page.getByRole("button", { name: "Plán", exact: true }).click();
    await expectDialogEntrance(page, "Nový recept", "scale", () =>
      page.getByRole("button", { name: "+ Nový recept" }).click(),
    );

    await exerciseDesktopCameraAndUpload(page);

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

    await exerciseResponsiveNewIngredientDialog(page, field);
    await expect(field, "Picking an ingredient must keep focus").toBeFocused();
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
    await page.getByRole("button", { name: "Seznam", exact: true }).click();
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

    await page.getByRole("link", { name: "Nainstalovat aplikaci pro Android" }).click();
    await expect(page).toHaveURL(`${origin}/?install=android`);
  });

  test("reuses ingredient photos in shopping drafts and requires AI consent before generation", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    const { potatoPhotoId } = await household.seedBramboraky({ recipePhoto: false });

    await page.goto(`${origin}/?desktop=1`);
    await page.getByRole("button", { name: "Seznam", exact: true }).click();
    const input = page.getByPlaceholder("Co je potřeba?");
    await input.fill("bram");
    await page.getByRole("option", { name: "Brambory", exact: true }).click();

    const tile = page.getByRole("button", { name: "Změnit fotku položky Brambory", exact: true });
    await expect(tile.locator("img")).toHaveAttribute("src", `/api/photos/${potatoPhotoId}`);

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

    // Web consent names OpenAI first, then Google Gemini, and only then sends the request.
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("Upravit Brambory").click();
    await button("Změnit fotku položky Brambory").click();
    const drawer = page.getByRole("dialog", { name: "Fotka položky" });
    let sent = 0;
    page.on("request", (request) => {
      if (request.url() === `${origin}/api/photos/generate`) sent += 1;
    });
    await drawer.getByRole("button", { name: "Vygenerovat obrázek", exact: true }).click();
    await expect(drawer.getByText("pošle jen název položky, nejdřív službě OpenAI")).toBeVisible();
    await expect(drawer.getByText("pošle stejný název službě Google Gemini")).toBeVisible();
    expect(sent, "Nothing should be sent before confirmation").toBe(0);

    await page.route(
      `${origin}/api/photos/generate`,
      (route) => route.fulfill({ contentType: "image/jpeg", body: Buffer.from(tinyJpegBytes) }),
      { times: 1 },
    );
    const requestPromise = page.waitForRequest(`${origin}/api/photos/generate`);
    await drawer.getByRole("button", { name: "Odeslat a vygenerovat", exact: true }).click();
    expectIngredientGenerateRequest(await requestPromise, "Brambory");
    await expect(drawer).toBeHidden();
  });
});
