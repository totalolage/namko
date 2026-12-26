import type { Page } from "@playwright/test";
import * as Schema from "effect/Schema";
import { RegenerateRequest } from "../packages/core/src/enrichment";
import { expect, test } from "./fixtures";
import {
  expectNoHorizontalOverflow,
  expectRecipeHero,
  gramOption,
  pieceOption,
  requireBox,
  sleep,
  tinyJpegBytes,
  waitForSyncPush,
} from "./helpers";

const manualImageAction = /fotku|obrázek|ilustraci/;
const adjustOption = /Upravit obrázek/;
const regenerateOption = /Přegenerovat obrázek/;
const forbiddenImageAction = /odpojit|nahrát/i;
const decodeRegenerateBody = Schema.decodeUnknownSync(RegenerateRequest);

interface CapturedRegenerate {
  readonly raw: string;
  readonly body: RegenerateRequest;
}

const packOption = /^balení$/;
const canOption = /^konzerva( |$)/;
const kilogramOption = /^kilogram( |$)/;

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
          }),
        ),
      ),
    }),
  ),
});
const decodeSyncPush = Schema.decodeUnknownSync(SyncPushBody);

async function fillDirectIngredient(page: Page, name: string): Promise<void> {
  const field = page.getByRole("combobox", { name: "Surovina", exact: true }).last();
  await field.fill(name);
  await expect(page.getByRole("option", { name: `+ Nová surovina „${name}“` })).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

async function pickDraftIngredient(page: Page, name: string): Promise<void> {
  const field = page.getByRole("combobox", { name: "Surovina", exact: true }).last();
  const amount = page.getByLabel("Množství", { exact: true }).last();
  const measureGap = async () => {
    const amountBox = await requireBox(amount, "amount field");
    const fieldBox = await requireBox(field, "ingredient combobox");
    return amountBox.y - fieldBox.y;
  };
  const before = await measureGap();
  await field.fill(name.slice(0, 3));
  const match = page.getByRole("option", { name: `${name} Nová` });
  await expect(match).toBeVisible();
  const after = await measureGap();
  expect(
    Math.abs(after - before),
    `Suggestions moved amount field from ${before} to ${after}`,
  ).toBeLessThanOrEqual(1);
  await match.tap();
  await expect(field).toHaveValue(name);
  await expect(match).toBeHidden();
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
      const fieldsBottom = Math.max(amount.bottom, taste.bottom);
      return (
        photo.right <= name.left &&
        photo.right <= amount.left &&
        photo.top <= name.top + 1 &&
        photo.bottom >= amount.bottom - 1 &&
        photo.bottom <= fieldsBottom + 1 &&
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

  test("creates a recipe with direct ingredient entry without manual image actions", async ({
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
    await expect(page.getByRole("button", { name: manualImageAction })).toHaveCount(0);
    await fillDirectIngredient(page, "Brambory");
    await expectResponsiveIngredientRow(page);

    const staged = new Set<string>();
    for (const name of ["Mouka", "Vejce", "Mouka", "Česnek", "Majoránka"] as const) {
      await page.getByRole("button", { name: "+ Další surovina" }).click();
      if (staged.has(name)) {
        await pickDraftIngredient(page, name);
      } else {
        await fillDirectIngredient(page, name);
        staged.add(name);
      }
    }

    await page.getByRole("button", { name: "+ Další surovina" }).click();
    await fillDirectIngredient(page, "Kopr");
    const removeDill = page.getByRole("button", { name: "Odebrat surovinu Kopr", exact: true });
    await expect(removeDill.locator("svg")).toBeVisible();
    await removeDill.click();
    await expect(removeDill).toHaveCount(0);

    await page.getByRole("checkbox", { name: "Podle chuti" }).last().click();
    await page.getByLabel("Množství", { exact: true }).first().fill("4");
    await page.getByRole("combobox", { name: "Jednotka", exact: true }).first().fill("ks");
    await page.getByRole("option", { name: pieceOption }).first().click();

    const savedPromise = waitForSyncPush(page, "recipe", "Bramboráky");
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
    expect(potatoLine?.amount).toBe(4);
    expect(potatoLine?.unit).toBe("ks");

    expect(recipe?.photo).toBeUndefined();
    expect(uploads.size).toBe(0);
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

    await expect(page.getByRole("button", { name: "Změnit fotku receptu" })).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Změnit fotku: Brambory" }),
      "Recipe editor must not change a household item photo",
    ).toHaveCount(0);

    // Loaded ingredient images stay pinned to the row height via an out-of-flow fill wrapper.
    const firstPreview = page.getByTestId("ingredient-preview").first();
    await expect(firstPreview.locator("img")).toBeVisible();
    const previewMetrics = await firstPreview.evaluate((node) => {
      const photo = node.getBoundingClientRect();
      const fill = node.firstElementChild;
      const fillRect = fill?.getBoundingClientRect();
      const fillPosition = fill === null ? null : getComputedStyle(fill).position;
      const row = node.parentElement;
      const fields = row?.children[1]?.getBoundingClientRect();
      return {
        photo: { top: photo.top, bottom: photo.bottom, width: photo.width, height: photo.height },
        fillPosition,
        fillRect:
          fillRect === undefined
            ? null
            : {
                top: fillRect.top,
                bottom: fillRect.bottom,
                width: fillRect.width,
                height: fillRect.height,
              },
        fields:
          fields === undefined
            ? null
            : { top: fields.top, bottom: fields.bottom, height: fields.height },
      };
    });
    expect(previewMetrics.fillPosition).toBe("absolute");
    expect(previewMetrics.fields).not.toBeNull();
    expect(previewMetrics.fillRect).not.toBeNull();
    if (previewMetrics.fields === null || previewMetrics.fillRect === null) {
      throw new Error("Missing ingredient preview layout metrics");
    }
    expect(
      Math.abs(previewMetrics.photo.height - previewMetrics.fields.height),
    ).toBeLessThanOrEqual(2);
    expect(
      Math.abs(previewMetrics.fillRect.height - previewMetrics.photo.height),
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(previewMetrics.fillRect.width - previewMetrics.photo.width),
    ).toBeLessThanOrEqual(1);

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
    await fillDirectIngredient(page, "Kmín");
    await amount.focus();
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
    household,
    origin,
  }) => {
    const flour = "Celozrnná špaldová mouka jemně mletá";
    await household.push([{ kind: "add", item: "item-flour", name: flour, amount: 1, unit: "kg" }]);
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
    await ingredient.fill("špaldová");
    await expect(ingredientList.getByRole("option", { name: flour })).toBeVisible();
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

  test("adjusts or regenerates an existing recipe illustration via shared drawer/dialog while preserving autosave", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    const heroSha = "a".repeat(64);
    const profileSha = "b".repeat(64);
    const requests: CapturedRegenerate[] = [];
    let mode: "delay-ok" | "ok" | "invalid" = "delay-ok";
    let releasePending: (() => void) | undefined;

    await household.seedBramboraky();
    await page.route(`${origin}/api/enrichment**`, async (route) => {
      const request = route.request();
      const { pathname } = new URL(request.url());
      if (pathname === "/api/enrichment") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            revision: 1,
            locales: ["cs", "uk"],
            entities: {
              "recipe:recipe-bramboraky": {
                conceptId: "concept-bramboraky",
                source: "auto",
                status: "ready",
                sharedCount: 1,
              },
            },
            concepts: {
              "concept-bramboraky": {
                id: "concept-bramboraky",
                kind: "recipe",
                slug: "bramboraky",
                variants: {
                  hero: { sha256: heroSha, contentType: "image/jpeg", width: 1, height: 1 },
                  profile: { sha256: profileSha, contentType: "image/jpeg", width: 1, height: 1 },
                },
              },
            },
            translations: {},
            translationMeta: {},
          }),
        });
        return;
      }
      if (pathname === `/api/enrichment/blobs/${heroSha}`) {
        await route.fulfill({
          status: 200,
          contentType: "image/jpeg",
          body: Buffer.from(tinyJpegBytes),
        });
        return;
      }
      if (pathname === "/api/enrichment/regenerate" && request.method() === "POST") {
        requests.push({
          raw: request.postData() ?? "",
          body: decodeRegenerateBody(request.postDataJSON()),
        });
        if (mode === "delay-ok") {
          await new Promise<void>((resolve) => {
            releasePending = resolve;
          });
          await route.fulfill({
            status: 202,
            contentType: "application/json",
            body: JSON.stringify({ queued: true }),
          });
          return;
        }
        if (mode === "invalid") {
          await route.fulfill({
            status: 400,
            contentType: "application/json",
            body: JSON.stringify({ error: "invalid" }),
          });
          return;
        }
        await route.fulfill({
          status: 202,
          contentType: "application/json",
          body: JSON.stringify({ queued: true }),
        });
        return;
      }
      await route.fallback();
    });

    await page.goto(`${origin}/app/`);
    await page.getByRole("tab", { name: "Kuchařka" }).click();
    await page.getByText("Bramboráky", { exact: true }).click();
    await page.getByRole("button", { name: "Upravit", exact: true }).click();

    const image = page.getByTestId("recipe-editor-image").locator('img[alt="Fotka receptu"]');
    await expect(image).toBeVisible();
    const trigger = page.getByRole("button", { name: "Obrázek receptu", exact: true });
    await expect(trigger).toBeVisible();
    const imageBox = await requireBox(image, "recipe editor image");
    const triggerBox = await requireBox(trigger, "recipe image corner control");
    expect(triggerBox.width).toBeGreaterThanOrEqual(44);
    expect(triggerBox.height).toBeGreaterThanOrEqual(44);
    expect(triggerBox.x).toBeGreaterThanOrEqual(imageBox.x);
    expect(triggerBox.y).toBeGreaterThanOrEqual(imageBox.y);
    expect(triggerBox.x + triggerBox.width).toBeLessThanOrEqual(imageBox.x + imageBox.width + 1);
    expect(triggerBox.y + triggerBox.height).toBeLessThanOrEqual(imageBox.y + imageBox.height + 1);
    await expectNoHorizontalOverflow(page);

    // Phone bottom drawer: Adjust image with trimmed instructions and pending -> queued transition.
    await trigger.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Obrázek receptu", { exact: true })).toBeVisible();
    const adjustRadio = dialog.getByRole("radio", { name: adjustOption });
    const regenRadio = dialog.getByRole("radio", { name: regenerateOption });
    await expect(adjustRadio).toBeChecked();
    await expect(regenRadio).not.toBeChecked();
    await expect(dialog.locator('input[type="file"]')).toHaveCount(0);
    await expect(dialog.getByText(forbiddenImageAction)).toHaveCount(0);

    const instructions = dialog.getByLabel("Pokyny (volitelné)", { exact: true });
    await instructions.fill("  víc bylinek  ");
    await dialog.getByRole("button", { name: "Odeslat úpravu", exact: true }).click();

    await expect(dialog.getByText("Odesílám požadavek…", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Odesílám…", exact: true })).toBeDisabled();
    releasePending?.();

    await expect(dialog.getByText("Úprava obrázku je ve frontě", { exact: true })).toBeVisible();
    expect(requests).toHaveLength(1);
    expect(requests[0]?.body).toMatchObject({
      entityKind: "recipe",
      entityId: "recipe-bramboraky",
      instructions: "víc bylinek",
      referenceSha256: heroSha,
    });
    expect(requests[0]?.body.membership.length ?? 0).toBeGreaterThan(0);
    expect(requests[0]?.raw).not.toContain('"detach"');

    await dialog.getByRole("button", { name: "Hotovo", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Úprava obrázku je ve frontě", { exact: true })).toBeVisible();

    // Wide/unfolded centered dialog: Regenerate image with blank instructions omits both optional fields.
    mode = "ok";
    await page.setViewportSize({ width: 965, height: 810 });
    await trigger.click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("radio", { name: regenerateOption }).click();
    await dialog.getByLabel("Pokyny (volitelné)", { exact: true }).fill("   \n  ");
    await dialog.getByRole("button", { name: "Přegenerovat", exact: true }).click();
    await expect(dialog.getByText("Nový obrázek je ve frontě", { exact: true })).toBeVisible();
    expect(requests).toHaveLength(2);
    expect(requests[1]?.body).toMatchObject({
      entityKind: "recipe",
      entityId: "recipe-bramboraky",
    });
    expect(requests[1]?.raw).not.toContain('"instructions"');
    expect(requests[1]?.raw).not.toContain('"referenceSha256"');
    expect(requests[1]?.raw).not.toContain('"detach"');
    await dialog.getByRole("button", { name: "Hotovo", exact: true }).click();
    await expect(dialog).toBeHidden();

    // Failure preserves instructions and lets the user switch to Regenerate and retry cleanly.
    await page.setViewportSize({ width: 390, height: 844 });
    mode = "invalid";
    await trigger.click();
    const retryInstructions = dialog.getByLabel("Pokyny (volitelné)", { exact: true });
    await retryInstructions.fill("světlejší pozadí");
    await dialog.getByRole("button", { name: "Odeslat úpravu", exact: true }).click();
    await expect(dialog.getByText("Obrázek se mezitím změnil", { exact: true })).toBeVisible();
    await expect(retryInstructions).toHaveValue("světlejší pozadí");

    mode = "ok";
    await dialog.getByRole("radio", { name: regenerateOption }).click();
    await expect(dialog.getByText("Obrázek se mezitím změnil", { exact: true })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Přegenerovat", exact: true }).click();
    await expect(dialog.getByText("Nový obrázek je ve frontě", { exact: true })).toBeVisible();
    expect(requests).toHaveLength(4);
    expect(requests[3]?.body).toMatchObject({
      entityKind: "recipe",
      entityId: "recipe-bramboraky",
      instructions: "světlejší pozadí",
    });
    expect(requests[3]?.raw).not.toContain('"referenceSha256"');
    expect(requests[3]?.raw).not.toContain('"detach"');
    await dialog.getByRole("button", { name: "Hotovo", exact: true }).click();
    await expect(dialog).toBeHidden();

    // Recipe editor autosave continues working normally after image sheet interactions.
    const saved = waitForSyncPush(page, "recipe", "Bramboráky s bylinkami");
    await page.getByLabel("Název jídla", { exact: true }).fill("Bramboráky s bylinkami");
    await saved;
  });

  test("uses fallback profile SHA for adjust when hero variant is absent", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    const profileSha = "c".repeat(64);
    const requests: CapturedRegenerate[] = [];

    await household.seedBramboraky({ recipePhoto: false });
    await page.route(`${origin}/api/enrichment**`, async (route) => {
      const request = route.request();
      const { pathname } = new URL(request.url());
      if (pathname === "/api/enrichment") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            revision: 1,
            locales: ["cs", "uk"],
            entities: {
              "recipe:recipe-bramboraky": {
                conceptId: "concept-fallback",
                source: "auto",
                status: "ready",
                sharedCount: 1,
              },
            },
            concepts: {
              "concept-fallback": {
                id: "concept-fallback",
                kind: "recipe",
                slug: "bramboraky",
                variants: {
                  profile: { sha256: profileSha, contentType: "image/jpeg", width: 1, height: 1 },
                },
              },
            },
            translations: {},
            translationMeta: {},
          }),
        });
        return;
      }
      if (pathname === `/api/enrichment/blobs/${profileSha}`) {
        await route.fulfill({
          status: 200,
          contentType: "image/jpeg",
          body: Buffer.from(tinyJpegBytes),
        });
        return;
      }
      if (pathname === "/api/enrichment/regenerate" && request.method() === "POST") {
        requests.push({
          raw: request.postData() ?? "",
          body: decodeRegenerateBody(request.postDataJSON()),
        });
        await route.fulfill({
          status: 202,
          contentType: "application/json",
          body: JSON.stringify({ queued: true }),
        });
        return;
      }
      await route.fallback();
    });

    await page.goto(`${origin}/app/`);
    await page.getByRole("tab", { name: "Kuchařka" }).click();
    await page.getByText("Bramboráky", { exact: true }).click();
    await page.getByRole("button", { name: "Upravit", exact: true }).click();

    await expect(
      page.getByTestId("recipe-editor-image").locator('img[alt="Fotka receptu"]'),
    ).toBeVisible();
    await page.getByRole("button", { name: "Obrázek receptu", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("radio", { name: adjustOption })).toBeChecked();
    await dialog.getByRole("button", { name: "Odeslat úpravu", exact: true }).click();
    await expect(dialog.getByText("Úprava obrázku je ve frontě", { exact: true })).toBeVisible();
    expect(requests).toHaveLength(1);
    expect(requests[0]?.body).toMatchObject({
      entityKind: "recipe",
      entityId: "recipe-bramboraky",
      referenceSha256: profileSha,
    });
    expect(requests[0]?.raw).not.toContain('"instructions"');
    expect(requests[0]?.raw).not.toContain('"detach"');
  });

  test("limits legacy recipe photo to regenerate only without referenceSha256", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    const requests: CapturedRegenerate[] = [];

    await household.seedBramboraky({ recipePhoto: true });
    await page.route(`${origin}/api/enrichment**`, async (route) => {
      const request = route.request();
      const { pathname } = new URL(request.url());
      if (pathname === "/api/enrichment") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            revision: 1,
            locales: ["cs", "uk"],
            entities: {},
            concepts: {},
            translations: {},
            translationMeta: {},
          }),
        });
        return;
      }
      if (pathname === "/api/enrichment/regenerate" && request.method() === "POST") {
        requests.push({
          raw: request.postData() ?? "",
          body: decodeRegenerateBody(request.postDataJSON()),
        });
        await route.fulfill({
          status: 202,
          contentType: "application/json",
          body: JSON.stringify({ queued: true }),
        });
        return;
      }
      await route.fallback();
    });

    await page.goto(`${origin}/app/`);
    await page.getByRole("tab", { name: "Kuchařka" }).click();
    await page.getByText("Bramboráky", { exact: true }).click();
    await page.getByRole("button", { name: "Upravit", exact: true }).click();

    await expect(
      page.getByTestId("recipe-editor-image").locator('img[alt="Fotka receptu"]'),
    ).toBeVisible();
    await page.getByRole("button", { name: "Obrázek receptu", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("radio", { name: adjustOption })).toBeDisabled();
    await expect(dialog.getByRole("radio", { name: regenerateOption })).toBeChecked();
    await expect(
      dialog.getByText("Původní fotku nelze upravit, můžete ji jen přegenerovat.", { exact: true }),
    ).toBeVisible();
    await dialog.getByLabel("Pokyny (volitelné)", { exact: true }).fill("křupavé okraje");
    await dialog.getByRole("button", { name: "Přegenerovat", exact: true }).click();
    await expect(dialog.getByText("Nový obrázek je ve frontě", { exact: true })).toBeVisible();
    expect(requests).toHaveLength(1);
    expect(requests[0]?.body).toMatchObject({
      entityKind: "recipe",
      entityId: "recipe-bramboraky",
      instructions: "křupavé okraje",
    });
    expect(requests[0]?.raw).not.toContain('"referenceSha256"');
    expect(requests[0]?.raw).not.toContain('"detach"');
  });
});
