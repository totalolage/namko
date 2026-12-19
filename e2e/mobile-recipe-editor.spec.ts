import type { Locator, Page } from "@playwright/test";
import * as Schema from "effect/Schema";
import { expect, test } from "./fixtures";
import {
  expectBorderLabel,
  expectIngredientGenerateRequest,
  expectNoHorizontalOverflow,
  expectRecipeHero,
  gramOption,
  pieceOption,
  requireBox,
  sleep,
  tinyJpegBase64,
  tinyJpegBytes,
  waitForSyncPush,
} from "./helpers";

const packOption = /^balení$/;
const canOption = /^konzerva( |$)/;
const kilogramOption = /^kilogram( |$)/;

const GenerateRequest = Schema.Struct({
  membership: Schema.String,
  name: Schema.String,
  ingredients: Schema.Array(Schema.String),
  fallback: Schema.optional(Schema.String),
  subject: Schema.optional(Schema.String),
  instructions: Schema.optional(Schema.String),
});
const decodeGenerateRequest = Schema.decodeUnknownSync(GenerateRequest);

const SyncPushBody = Schema.Struct({
  operations: Schema.Array(
    Schema.Struct({
      kind: Schema.String,
      photo: Schema.optional(Schema.String),
      ingredients: Schema.optional(
        Schema.Array(
          Schema.Struct({
            item: Schema.String,
            name: Schema.String,
            amount: Schema.NullOr(Schema.Number),
            unit: Schema.String,
            toTaste: Schema.optional(Schema.Boolean),
            itemPhoto: Schema.optional(Schema.String),
            commonPacks: Schema.optional(
              Schema.Array(Schema.Struct({ amount: Schema.Number, unit: Schema.String })),
            ),
          }),
        ),
      ),
    }),
  ),
});
const decodeSyncPush = Schema.decodeUnknownSync(SyncPushBody);

async function expectGenerateLabelLayout(generate: Locator, expectedLines: 1 | 2): Promise<void> {
  await generate.getByText("Vygenerovat obrázek", { exact: true }).evaluate((label, count) => {
    const button = label.closest('[role="button"]');
    if (button === null) throw new Error("Missing generate button container");
    const box = button.getBoundingClientRect();
    const style = getComputedStyle(button);
    const svg = button.querySelector("svg");
    if (svg === null) throw new Error("Missing generate button icon");
    const icon = svg.getBoundingClientRect();
    const textBox = label.getBoundingClientRect();
    if (
      Math.abs(icon.left - box.left - Number.parseFloat(style.paddingLeft)) > 1 ||
      Math.abs(textBox.left - icon.right - 12) > 1 ||
      Math.abs(textBox.right - box.right + Number.parseFloat(style.paddingRight)) > 1
    ) {
      throw new Error("Generate label must fill the remaining width after the icon and 12px gap");
    }
    const range = document.createRange();
    range.selectNodeContents(label);
    const lines = [range.getBoundingClientRect()];
    if (count === 2) {
      const text = label.firstChild;
      if (text === null || text.textContent === null)
        throw new Error("Missing generate label text");
      const space = text.textContent.indexOf(" ");
      range.setEnd(text, space);
      const firstLine = range.getBoundingClientRect();
      lines[0] = firstLine;
      range.setStart(text, space + 1);
      range.setEnd(text, text.textContent.length);
      const secondLine = range.getBoundingClientRect();
      lines.push(secondLine);
      if (secondLine.top < firstLine.bottom) throw new Error("Generate label did not wrap");
    }
    for (const line of lines) {
      if (
        Math.abs(line.left - textBox.left) > 1 ||
        line.right > textBox.right + 1 ||
        line.top < box.top ||
        line.bottom > box.bottom
      ) {
        throw new Error("Every Generate line must be left-aligned and visible");
      }
    }
  }, expectedLines);
}

async function exerciseRecipePhotoOptions(page: Page, origin: string): Promise<void> {
  const tile = page.getByRole("button", { name: "Přidat fotku receptu" });
  await tile.click();
  const drawer = page.getByRole("dialog");
  const take = drawer.getByRole("button", { name: "Vyfotit" });
  await expect(take).toBeVisible();
  await expect(
    drawer.getByRole("button", { name: "Zrušit" }),
    "Initial photo options must not have a redundant cancel action",
  ).toHaveCount(0);

  const generate = drawer.getByRole("button", { name: "Vygenerovat obrázek" });
  const size = page.viewportSize();
  expect(size).not.toBeNull();
  const originalWidth = size?.width ?? 390;
  const originalHeight = size?.height ?? 844;
  await expectGenerateLabelLayout(generate, 1);
  await page.setViewportSize({ width: 210, height: originalHeight });
  await expectGenerateLabelLayout(generate, 2);
  await page.setViewportSize({ width: originalWidth, height: originalHeight });

  await page.mouse.click(10, 12);
  await expect(drawer).toBeHidden();

  await tile.click();
  const chooserPromise = page.waitForEvent("filechooser");
  await take.click();
  const camera = await chooserPromise;
  expect(await camera.element().getAttribute("capture")).toBe("environment");
  await camera.setFiles([]);

  await tile.click();
  await expect(page.getByRole("button", { name: "Nahrát obrázek" })).toBeVisible();
  await page.getByRole("button", { name: "Vygenerovat obrázek" }).click();
  await expect(drawer.getByText("Vygenerovat obrázek?", { exact: true })).toBeVisible();
  const instructions = drawer.getByRole("textbox", { name: "Další pokyny (volitelné)" });
  expect(await drawer.textContent()).toBe(
    "Vygenerovat obrázek?Další pokyny (volitelné)VygenerovatZrušit",
  );

  await instructions.fill("Bez omáčky");
  await page.getByRole("button", { name: "Zrušit", exact: true }).click();
  await expect(page.getByRole("button", { name: "Vygenerovat", exact: true })).toBeHidden();

  await tile.click();
  await page.getByRole("button", { name: "Vygenerovat obrázek" }).click();
  await expect(instructions).toBeVisible();
  await expect(instructions, "Cancelled instructions must not persist").toHaveValue("");

  await instructions.fill("  S čerstvou bazalkou  ");
  const unavailable = page.waitForResponse(
    (response) => response.url().endsWith("/api/photos/generate") && response.status() === 200,
  );
  await page.getByRole("button", { name: "Vygenerovat", exact: true }).click();
  const sentBody = decodeGenerateRequest((await unavailable).request().postDataJSON());
  expect(sentBody.instructions).toBe("S čerstvou bazalkou");
  expect(sentBody.fallback).toBe("gemini");
  await expect(page.getByText("Vytváření obrázků teď není dostupné.")).toBeVisible();

  await page.route(
    `${origin}/api/photos/generate`,
    (route) => route.fulfill({ status: 402, json: { error: "generation-quota" } }),
    { times: 1 },
  );
  await tile.click();
  await drawer.getByRole("button", { name: "Vygenerovat obrázek" }).click();
  await drawer.getByRole("button", { name: "Vygenerovat", exact: true }).click();
  await expect(drawer).toBeHidden();
  await expect(
    page.getByText("Pro vytváření obrázků chybí kredit nebo placený přístup."),
  ).toBeVisible();

  const pending = Promise.withResolvers<void>();
  await page.route(
    `${origin}/api/photos/generate`,
    async (route) => {
      await pending.promise;
      await route.fulfill({
        contentType: "application/x-ndjson",
        body: `{"type":"preview","image":"${tinyJpegBase64}"}\n{"type":"complete","image":"${tinyJpegBase64}"}\n`,
      });
    },
    { times: 1 },
  );
  await tile.click();
  await page.getByRole("button", { name: "Vygenerovat obrázek" }).click();
  await page.getByRole("button", { name: "Vygenerovat", exact: true }).click();
  try {
    const generating = page.getByRole("button", { name: "Vytvářím obrázek…" });
    await expect(generating.getByText("Vytvářím obrázek…")).toBeVisible();
    await expect(generating.locator("svg")).toBeVisible();
    await expect(page.getByText("Přestat čekat")).toHaveCount(0);
  } finally {
    pending.resolve();
  }
  await expect(page.getByRole("button", { name: "Změnit fotku receptu" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
}

async function generatePotatoPhoto(page: Page, origin: string): Promise<void> {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Přidat fotku: Brambory").click();
  await expect(button("Vyfotit")).toBeVisible();
  await expect(button("Nahrát obrázek")).toBeVisible();
  await button("Vygenerovat obrázek").click();
  await page.route(
    `${origin}/api/photos/generate`,
    (route) => route.fulfill({ contentType: "image/jpeg", body: Buffer.from(tinyJpegBytes) }),
    { times: 1 },
  );
  const sentPromise = page.waitForRequest(`${origin}/api/photos/generate`);
  await button("Vygenerovat").click();
  expectIngredientGenerateRequest(await sentPromise, "Brambory");
  await expect(button("Změnit fotku: Brambory")).toBeVisible();
  await expectNoHorizontalOverflow(page);
}

async function openNewIngredientSheet(
  page: Page,
  name: string,
): Promise<{ readonly sheet: Locator; readonly title: Locator }> {
  const field = page.getByRole("combobox", { name: "Surovina", exact: true }).last();
  const amount = page.getByLabel("Množství", { exact: true }).last();
  const measureGap = async () => {
    const amountBox = await requireBox(amount, "amount field");
    const fieldBox = await requireBox(field, "ingredient combobox");
    return amountBox.y - fieldBox.y;
  };
  const before = await measureGap();
  await field.fill(name);
  const create = page.getByRole("option", { name: `+ Nová surovina „${name}“` });
  await expect(create).toBeVisible();
  const after = await measureGap();
  expect(
    Math.abs(after - before),
    `Suggestions moved amount field from ${before} to ${after}`,
  ).toBeLessThanOrEqual(1);

  await create.tap();
  const sheet = page.getByRole("dialog");
  const title = sheet.getByLabel("Název", { exact: true });
  await expect(title).toHaveValue(name);
  return { sheet, title };
}

async function createStagedIngredient(page: Page, name: string): Promise<void> {
  const { sheet } = await openNewIngredientSheet(page, name);
  await sheet.getByRole("button", { name: "Přidat surovinu", exact: true }).click();
  await expect(sheet).toBeHidden();
}

async function createPotatoIngredient(page: Page, origin: string): Promise<void> {
  const { sheet, title } = await openNewIngredientSheet(page, "Brambory");
  await expect(sheet.getByLabel("Úchyt panelu")).toBeVisible();
  const phone = page.viewportSize() ?? { width: 390, height: 844 };
  await page.setViewportSize({ width: 820, height: 850 });
  await expect(
    sheet.getByRole("button", { name: "Zavřít", exact: true }).filter({ has: page.locator("svg") }),
  ).toBeVisible();
  const box = await requireBox(title, "unfolded ingredient title");
  expect(box.x).toBeGreaterThanOrEqual(100);
  expect(box.x + box.width).toBeLessThanOrEqual(720);
  await page.setViewportSize(phone);
  await expect(sheet.getByLabel("Úchyt panelu")).toBeVisible();
  await generatePotatoPhoto(page, origin);
  await sheet.getByLabel("Velikost", { exact: true }).fill("2");
  await sheet.getByRole("combobox", { name: "Jednotka", exact: true }).fill("ks");
  await expectBorderLabel(sheet, "Název", title);
  await expectBorderLabel(sheet, "Velikost", sheet.getByLabel("Velikost", { exact: true }));
  await expectBorderLabel(
    sheet,
    "Jednotka",
    sheet.getByRole("combobox", { name: "Jednotka", exact: true }),
  );
  await sheet.getByRole("option", { name: pieceOption }).first().click();
  await sheet.getByRole("button", { name: "+ Přidat balení" }).click();
  await sheet.getByRole("button", { name: "Přidat surovinu", exact: true }).click();
  await expect(sheet).toBeHidden();
}

async function expectResponsiveIngredientRow(page: Page): Promise<void> {
  const original = page.viewportSize() ?? { width: 390, height: 844 };
  for (const width of [320, 965] as const) {
    await page.setViewportSize({ width, height: 810 });
    await page.waitForFunction((wide) => {
      const box = (label: string) =>
        document.querySelector(`[aria-label="${label}"]`)?.getBoundingClientRect();
      const photo = document
        .querySelector('[data-testid="ingredient-preview"]')
        ?.getBoundingClientRect();
      const name = box("Surovina");
      const remove = box("Odebrat surovinu Brambory");
      const amount = box("Množství");
      const unit = box("Jednotka");
      const taste = box("Podle chuti");
      if (
        photo === undefined ||
        name === undefined ||
        remove === undefined ||
        amount === undefined ||
        unit === undefined ||
        taste === undefined
      ) {
        return false;
      }
      return (
        photo.right <= name.left &&
        photo.right <= amount.left &&
        photo.top <= name.top + 1 &&
        photo.bottom >= amount.bottom - 1 &&
        name.right <= remove.left &&
        remove.width >= 44 &&
        remove.height >= 44 &&
        amount.right <= unit.left &&
        (wide ? taste.left >= unit.right && taste.top < unit.bottom : taste.top >= unit.bottom)
      );
    }, width === 965);
    await expectNoHorizontalOverflow(page);
  }
  await page.setViewportSize(original);
  await expect(page.getByLabel("Surovina", { exact: true })).toHaveValue("Brambory");
}

test.describe("mobile recipe editor", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("creates a recipe with photo generation, staged ingredients, common packs and distinct photo uploads", async ({
    connectedPage: page,
    origin,
  }) => {
    await page.goto(`${origin}/app/`);
    await page.getByRole("tab", { name: "Kuchařka" }).click();
    await page.getByRole("button", { name: "Přidat recept", exact: true }).click();

    const heading = await requireBox(
      page.getByRole("heading", { name: "Nový recept" }),
      "new recipe heading",
    );
    const back = await requireBox(page.getByRole("link", { name: "Zpět" }), "back link");
    const viewportWidth = page.viewportSize()?.width ?? 390;
    expect(Math.abs(heading.x + heading.width / 2 - viewportWidth / 2)).toBeLessThanOrEqual(2);
    expect(Math.abs(heading.y + heading.height / 2 - back.y - back.height / 2)).toBeLessThanOrEqual(
      2,
    );
    expect(back.x + back.width).toBeLessThanOrEqual(heading.x + 1);

    await page.getByLabel("Název jídla", { exact: true }).fill("Bramboráky");
    await exerciseRecipePhotoOptions(page, origin);
    await createPotatoIngredient(page, origin);
    await expectResponsiveIngredientRow(page);

    const staged = new Set<string>();
    for (const name of ["Mouka", "Vejce", "Mouka", "Česnek", "Majoránka"] as const) {
      await page.getByRole("button", { name: "+ Další surovina" }).click();
      const fields = page.getByRole("combobox", { name: "Surovina", exact: true });
      if (staged.has(name)) {
        await fields.last().fill(name);
        await page.getByRole("option", { name: `${name} Nová` }).tap();
      } else {
        await createStagedIngredient(page, name);
        staged.add(name);
      }
    }

    await page.getByRole("button", { name: "+ Další surovina" }).click();
    await createStagedIngredient(page, "Kopr");
    const removeDill = page.getByRole("button", { name: "Odebrat surovinu Kopr", exact: true });
    await expect(removeDill.locator("svg")).toBeVisible();
    await removeDill.click();
    await expect(removeDill).toHaveCount(0);

    await page.getByRole("checkbox", { name: "Podle chuti" }).last().click();
    await page.getByLabel("Množství", { exact: true }).first().fill("4");
    await page.getByRole("combobox", { name: "Jednotka", exact: true }).first().fill("ks");
    await page.getByRole("option", { name: pieceOption }).first().click();

    const savedPromise = waitForSyncPush(page, "recipe", "itemPhoto");
    const uploads = new Set<string>();
    page.on("response", (response) => {
      if (response.request().method() === "PUT" && response.ok()) {
        uploads.add(new URL(response.url()).pathname);
      }
    });
    await page.getByRole("button", { name: "Uložit recept" }).click();

    const pushPayload = decodeSyncPush((await savedPromise).request().postDataJSON());
    const recipe = pushPayload.operations.find((op) => op.kind === "recipe");
    expect(recipe).toBeDefined();
    const lines = recipe?.ingredients ?? [];
    expect(lines.some((line) => line.name === "Kopr")).toBe(false);
    const flour = lines.filter((line) => line.name === "Mouka");
    expect(flour).toHaveLength(2);
    expect(flour[0]?.item).toBe(flour[1]?.item);

    const spice = lines.find((line) => line.name === "Majoránka");
    expect(spice?.toTaste).toBe(true);
    expect(spice?.amount).toBeNull();
    expect(spice?.unit).toBe("");

    const potatoLine = lines.find((line) => line.name === "Brambory");
    expect(potatoLine?.commonPacks?.[0]?.amount).toBe(2);
    expect(potatoLine?.commonPacks?.[0]?.unit).toBe(potatoLine?.unit);

    const potatoId = potatoLine?.itemPhoto;
    const recipePhotoId = recipe?.photo;
    expect(potatoId).toBeTruthy();
    expect(recipePhotoId).toBeTruthy();
    expect(potatoId).not.toBe(recipePhotoId);

    await Promise.all(
      [potatoId ?? "", recipePhotoId ?? ""].map(async (id) => {
        const url = `/api/photos/${id}`;
        if (!uploads.has(url)) {
          await page.waitForResponse(
            (response) =>
              new URL(response.url()).pathname === url &&
              response.request().method() === "PUT" &&
              response.ok(),
          );
        }
      }),
    );
  });

  test("edits an existing recipe with autosave, keyboard resize focus and ingredient lookup", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.seedBramboraky();
    await page.goto(`${origin}/app/`);
    await page.getByRole("tab", { name: "Kuchařka" }).click();
    await page.getByText("Bramboráky", { exact: true }).click();

    await expectRecipeHero(page, 'img[alt="Fotka receptu"]');
    const edit = page.getByRole("button", { name: "Upravit", exact: true });
    await expect(edit.locator("svg")).toBeVisible();
    const button = await requireBox(edit, "edit recipe button");
    const title = await requireBox(
      page.getByRole("heading", { name: "Bramboráky" }),
      "recipe heading",
    );
    const viewportWidth = page.viewportSize()?.width ?? 390;
    expect(button.x).toBeGreaterThanOrEqual(title.x + title.width - 1);
    expect(Math.abs(button.y + button.height / 2 - title.y - title.height / 2)).toBeLessThanOrEqual(
      2,
    );
    expect(Math.abs(title.x + title.width / 2 - viewportWidth / 2)).toBeLessThanOrEqual(2);
    await edit.click();

    await expect(page.getByRole("button", { name: "Změnit fotku receptu" })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Změnit fotku: Brambory" }),
      "Recipe editor must not change a household item photo",
    ).toHaveCount(0);

    await page.getByRole("button", { name: "+ Další surovina" }).click();
    const names = page.getByRole("combobox", { name: "Surovina", exact: true });
    const field = names.last();
    const amount = page.getByLabel("Množství", { exact: true }).last();
    const unit = page.getByRole("combobox", { name: "Jednotka", exact: true }).last();
    await amount.fill("500");
    await unit.fill("g");

    // Simulate the layout viewport shrinking while the last ingredient has focus.
    const size = page.viewportSize() ?? { width: 390, height: 844 };
    await page.setViewportSize({ width: size.width, height: 440 });
    await expect(
      page.getByRole("button", { name: "Uložit recept" }),
      "An existing recipe should autosave",
    ).toBeHidden();
    const unitHandle = await unit.elementHandle();
    expect(unitHandle).not.toBeNull();
    await page.waitForFunction(
      (input) => {
        if (input === null) return false;
        const rect = input.getBoundingClientRect();
        return (
          document.activeElement === input && rect.top >= 0 && rect.bottom <= window.innerHeight
        );
      },
      unitHandle,
      { timeout: 3000 },
    );
    await page.setViewportSize(size);

    await field.click();
    const potato = page.getByRole("option", { name: "Brambory", exact: true });
    await expect(potato).toBeVisible();
    await field.fill("bram");
    await potato.hover();
    await page.mouse.down();
    await page.mouse.move(2, 2);
    await page.mouse.up();
    await amount.focus();
    await expect(potato).toBeHidden();

    await field.tap();
    await potato.tap();
    await expect(field).toHaveValue("Brambory");
    await expect(potato).toBeHidden();
    await expect(amount).toHaveValue("500");
    await expect(unit).toHaveValue("g");

    const editedPromise = waitForSyncPush(page, "recipe", "Kmín");
    await createStagedIngredient(page, "Kmín");
    await expect(names.first()).toHaveValue("Brambory");
    await expect(field).toHaveValue("Kmín");
    await editedPromise;

    const removedPromise = waitForSyncPush(page, "recipe");
    await page.getByRole("button", { name: "Odebrat surovinu Kmín", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Odebrat surovinu Kmín", exact: true }),
    ).toHaveCount(0);
    const removedPayload = decodeSyncPush((await removedPromise).request().postDataJSON());
    const updatedRecipe = removedPayload.operations.find((op) => op.kind === "recipe");
    expect(updatedRecipe?.ingredients?.some((line) => line.name === "Kmín")).toBe(false);

    // Double-tapping a remove cross deletes only one row, never the next row shifting under it.
    await sleep(400);
    const removePotato = page.getByRole("button", {
      name: "Odebrat surovinu Brambory",
      exact: true,
    });
    const doubleTapSaved = waitForSyncPush(page, "recipe");
    await removePotato.dblclick();
    await expect(removePotato).toHaveCount(0);
    await expect(names.first()).toHaveValue("Mouka");
    const afterDoubleTap = decodeSyncPush((await doubleTapSaved).request().postDataJSON());
    const afterDoubleTapLines =
      afterDoubleTap.operations.find((op) => op.kind === "recipe")?.ingredients ?? [];
    expect(afterDoubleTapLines.map((line) => line.name)).toEqual([
      "Mouka",
      "Vejce",
      "Mouka",
      "Česnek",
      "Majoránka",
    ]);

    // A deliberate second removal at the same position via keyboard removes that row and moves focus.
    await sleep(400);
    const removeFirstFlour = page
      .getByRole("button", { name: "Odebrat surovinu Mouka", exact: true })
      .first();
    const secondRemoveSaved = waitForSyncPush(page, "recipe");
    await removeFirstFlour.focus();
    await page.keyboard.press("Enter");
    await expect(names.first()).toHaveValue("Vejce");
    await expect(
      page.getByRole("button", { name: "Odebrat surovinu Vejce", exact: true }),
    ).toBeFocused();
    const afterSecondRemove = decodeSyncPush((await secondRemoveSaved).request().postDataJSON());
    const afterSecondLines =
      afterSecondRemove.operations.find((op) => op.kind === "recipe")?.ingredients ?? [];
    expect(afterSecondLines.map((line) => line.name)).toEqual([
      "Vejce",
      "Mouka",
      "Česnek",
      "Majoránka",
    ]);
  });

  test("lets floating unit options outgrow a narrow input without breaking words across lines", async ({
    connectedPage: page,
    origin,
  }) => {
    await page.goto(`${origin}/app/`);
    await page.getByRole("tab", { name: "Kuchařka" }).click();
    await page.getByRole("button", { name: "Přidat recept", exact: true }).click();

    const unit = page.getByRole("combobox", { name: "Jednotka", exact: true }).first();
    const listbox = page.getByRole("listbox", { name: "Jednotka", exact: true });

    const expectSingleLineOptions = async (viewportWidth: number) => {
      await expect(listbox).toBeVisible();
      await expect(listbox.getByRole("option", { name: gramOption })).toBeVisible();
      await page.waitForFunction(
        (width) => {
          const list = document.querySelector('[role="listbox"][aria-label="Jednotka"]');
          const input = document.querySelector('[role="combobox"][aria-label="Jednotka"]');
          if (list === null || input === null) return false;
          const listBox = list.getBoundingClientRect();
          const inputBox = input.getBoundingClientRect();
          return (
            listBox.width > inputBox.width + 20 && listBox.left >= 7 && listBox.right <= width - 7
          );
        },
        viewportWidth,
        { timeout: 3000 },
      );

      const metrics = await listbox.evaluate((list) => {
        const rows = Array.from(list.querySelectorAll('[role="option"]'));
        return rows.map((row) => {
          const texts = Array.from(row.children).map((child) => {
            const range = document.createRange();
            range.selectNodeContents(child);
            const rects = Array.from(range.getClientRects()).filter(
              (rect) => rect.width > 0 && rect.height > 0,
            );
            const distinctLines = rects.reduce<number[]>((lines, rect) => {
              if (!lines.some((y) => Math.abs(y - rect.top) < 2)) lines.push(rect.top);
              return lines;
            }, []);
            return {
              text: child.textContent ?? "",
              lines: distinctLines.length,
              box: child.getBoundingClientRect(),
            };
          });
          return { text: row.textContent ?? "", texts };
        });
      });

      expect(metrics.length).toBeGreaterThanOrEqual(5);
      for (const row of metrics) {
        for (const part of row.texts) {
          expect(part.lines, `Option "${row.text}" wrapped "${part.text}"`).toBe(1);
        }
        const [title, detail] = row.texts;
        expect(
          detail === undefined || (title?.box.right ?? 0) <= detail.box.left + 1,
          `Option "${row.text}" overlapped title and detail`,
        ).toBe(true);
      }
      await expectNoHorizontalOverflow(page);
    };

    // Phone layout (narrow unit input next to amount) and inline "Podle chuti" layout (~520 px).
    for (const width of [390, 520] as const) {
      await page.setViewportSize({ width, height: 844 });
      await unit.click();
      await expectSingleLineOptions(width);

      // Filtering down to a narrow match and clearing must widen the popup again.
      await unit.fill("ks");
      await expect(listbox.getByRole("option", { name: pieceOption })).toBeVisible();
      await unit.fill("");
      await expectSingleLineOptions(width);

      await page.keyboard.press("Escape");
      await expect(listbox).toBeHidden();
    }

    // Ingredient combobox also expands wider than its input when a suggestion is longer.
    await page.setViewportSize({ width: 390, height: 844 });
    const ingredient = page.getByRole("combobox", { name: "Surovina", exact: true }).first();
    const ingredientList = page.getByRole("listbox", { name: "Surovina", exact: true });
    await ingredient.fill("Celozrnná špaldová mouka");
    await expect(ingredientList).toBeVisible();
    await page.waitForFunction(
      () => {
        const list = document.querySelector('[role="listbox"][aria-label="Surovina"]');
        const input = document.querySelector('[role="combobox"][aria-label="Surovina"]');
        if (list === null || input === null) return false;
        const listBox = list.getBoundingClientRect();
        const inputBox = input.getBoundingClientRect();
        return listBox.width > inputBox.width + 20 && listBox.left >= 7 && listBox.right <= 383;
      },
      undefined,
      { timeout: 3000 },
    );
    await expectNoHorizontalOverflow(page);
    await page.keyboard.press("Escape");
    await expect(ingredientList).toBeHidden();
  });

  test("lists an ingredient's existing and convertible units in a top section first", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.push([
      { kind: "unit", unit: "balení" },
      { kind: "unit", unit: "konzerva" },
      { kind: "add", item: "item-cibule", name: "Cibule", amount: 2, unit: "ks" },
      { kind: "add", item: "item-rajcata", name: "Rajčata", amount: 400, unit: "g" },
      { kind: "add", item: "item-sul", name: "Sůl", amount: null, unit: "" },
      {
        kind: "link",
        from: "konzerva",
        to: "g",
        fromAmount: 1,
        toAmount: 400,
        forItem: "item-rajcata",
      },
    ]);

    await page.goto(`${origin}/app/`);
    await page.getByRole("tab", { name: "Kuchařka" }).click();
    await page.getByRole("button", { name: "Přidat recept", exact: true }).click();

    const nameField = page.getByRole("combobox", { name: "Surovina", exact: true }).first();
    const unitField = page.getByRole("combobox", { name: "Jednotka", exact: true }).first();
    await nameField.click();
    await page.getByRole("option", { name: "Cibule", exact: true }).click();

    await unitField.click();
    const listbox = page.getByRole("listbox", { name: "Jednotka" });
    const existingGroup = listbox.getByRole("group", { name: "Pro tuto surovinu" });
    const otherGroup = listbox.getByRole("group", { name: "Ostatní jednotky" });
    await expect(existingGroup).toBeVisible();
    await expect(otherGroup).toBeVisible();
    await expect(listbox.getByRole("option").first()).toHaveAccessibleName(pieceOption);
    await expect(existingGroup.getByRole("option", { name: pieceOption })).toBeVisible();
    await expect(otherGroup.getByRole("option", { name: packOption })).toBeVisible();
    await existingGroup.getByRole("option", { name: pieceOption }).click();
    await expect(unitField).toHaveValue("ks");

    // Ingredient with weight + item-specific package link surfaces both direct and convertible units.
    await page.getByRole("button", { name: "+ Další surovina" }).click();
    const secondName = page.getByRole("combobox", { name: "Surovina", exact: true }).last();
    const secondUnit = page.getByRole("combobox", { name: "Jednotka", exact: true }).last();
    await secondName.click();
    await page.getByRole("option", { name: "Rajčata", exact: true }).click();
    await secondUnit.click();
    await expect(existingGroup.getByRole("option", { name: gramOption })).toBeVisible();
    await expect(existingGroup.getByRole("option", { name: canOption })).toBeVisible();
    await expect(existingGroup.getByRole("option", { name: kilogramOption })).toBeVisible();
    await expect(otherGroup.getByRole("option", { name: pieceOption })).toBeVisible();
    await page.keyboard.press("Escape");

    // Unmeasured ingredient with no known units omits section headers.
    await page.getByRole("button", { name: "+ Další surovina" }).click();
    const thirdName = page.getByRole("combobox", { name: "Surovina", exact: true }).last();
    const thirdUnit = page.getByRole("combobox", { name: "Jednotka", exact: true }).last();
    await thirdName.click();
    await page.getByRole("option", { name: "Sůl", exact: true }).click();
    await thirdUnit.click();
    await expect(listbox).toBeVisible();
    await expect(existingGroup).toHaveCount(0);
    await expect(otherGroup).toHaveCount(0);
  });
});
